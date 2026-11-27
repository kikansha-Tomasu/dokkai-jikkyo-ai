import {
  buildSmoothReadingTimeline,
  buildStepGazeWaypoints,
  estimateHumanReadingMs,
  estimateHumanSaccadeMs,
  formatReadingPaceLabel,
  getTotalWaypointsDurationMs,
  HUMAN_READING_SPEED,
  PENCIL_TEMPO_PRESETS,
  READING_PACE_PRESETS,
  sampleGazeAtTime,
  sampleSmoothTimelineAtTime,
  synthesizeReadingTrackFromAnnotations,
  type PixelReadingSegment,
} from '@/lib/eyeGaze.ts';
import { describe, expect, it } from 'vitest';

describe('eyeGaze (human average reading speed model)', () => {
  it('calculates human reading duration accurately for Japanese (chars/min) and English (WPM)', () => {
    // Modern JP: 500 chars/min -> 50 chars = 6000ms
    expect(HUMAN_READING_SPEED.modern_jp.ratePerMinute).toBe(500);
    expect(estimateHumanReadingMs('あ'.repeat(50), 'modern_jp')).toBe(6000);

    // Classical JP: 380 chars/min -> slower than modern JP
    expect(estimateHumanReadingMs('あ'.repeat(38), 'classical_jp')).toBe(6000);

    // Kanbun: 340 chars/min -> slowest deliberate reading
    expect(estimateHumanReadingMs('漢'.repeat(34), 'kanbun')).toBe(6000);

    // English: 180 WPM -> 18 words = 6000ms
    const eighteenWords = Array.from({ length: 18 }, (_, i) => `word${i}`).join(' ');
    expect(estimateHumanReadingMs(eighteenWords, 'english')).toBe(6000);

    // Short 2-char connector still gets realistic minimum fixation dwell (~240ms)
    expect(estimateHumanReadingMs('しかし', 'modern_jp')).toBeGreaterThanOrEqual(240);
  });

  it('scales saccade duration smoothly by pixel distance within human bounds', () => {
    expect(estimateHumanSaccadeMs(0)).toBe(0);
    expect(estimateHumanSaccadeMs(30)).toBeGreaterThanOrEqual(55);
    expect(estimateHumanSaccadeMs(500)).toBeLessThanOrEqual(260);
    expect(estimateHumanSaccadeMs(400)).toBeGreaterThan(estimateHumanSaccadeMs(40));
  });

  it('scans vertical Japanese columns top-to-bottom (rightmost column first)', () => {
    const waypoints = buildStepGazeWaypoints(
      [
        {
          rects: [
            { x: 200, y: 100, width: 22, height: 180 }, // Left column (read second)
            { x: 260, y: 100, width: 22, height: 180 }, // Right column (read first)
          ],
          unionRect: { x: 200, y: 100, width: 82, height: 180 },
          direction: 'vertical',
          quote: '最短距離で正解へ到達することこそが知的な洗練であると信じられている',
        },
      ],
      'modern_jp',
    );

    expect(waypoints.length).toBeGreaterThanOrEqual(2);
    // First waypoint should be in rightmost column (x ~ 271)
    expect(waypoints[0].x).toBeGreaterThan(250);
    // Last waypoint should be in left column (x ~ 211)
    expect(waypoints[waypoints.length - 1].x).toBeLessThan(230);
  });

  it('adds comparison regression saccade to toRect when an arrow or relation is present', () => {
    const waypoints = buildStepGazeWaypoints(
      [
        {
          rects: [{ x: 100, y: 120, width: 40, height: 24 }],
          unionRect: { x: 100, y: 120, width: 40, height: 24 },
          toRect: { x: 420, y: 240, width: 120, height: 24 },
          direction: 'horizontal',
          quote: 'it',
        },
      ],
      'english',
    );

    expect(waypoints.some((w) => w.kind === 'compare')).toBe(true);
    const compareWp = waypoints.find((w) => w.kind === 'compare');
    expect(compareWp?.x).toBeCloseTo(480, 0);
    expect(compareWp?.y).toBeCloseTo(252, 0);
  });

  it('samples smooth eye gaze trajectory, saccade states, and trail over elapsed time', () => {
    const waypoints = buildStepGazeWaypoints(
      [
        {
          rects: [{ x: 60, y: 100, width: 320, height: 20 }],
          unionRect: { x: 60, y: 100, width: 320, height: 20 },
          direction: 'horizontal',
          quote: 'Many people assume that filling every idle minute maximizes personal productivity',
        },
      ],
      'english',
      { x: 20, y: 20 },
    );

    const total = getTotalWaypointsDurationMs(waypoints);
    expect(total).toBeGreaterThan(1500);

    const early = sampleGazeAtTime(waypoints, 20, { x: 20, y: 20 });
    expect(early?.isSaccading).toBe(true);
    expect(early?.finished).toBe(false);

    const mid = sampleGazeAtTime(waypoints, total * 0.5, { x: 20, y: 20 });
    expect(mid?.progress).toBeGreaterThan(0.3);
    expect(mid?.progress).toBeLessThan(0.8);

    const end = sampleGazeAtTime(waypoints, total + 100, { x: 20, y: 20 });
    expect(end?.finished).toBe(true);
    expect(end?.progress).toBe(1);
    expect(end?.trail.length).toBeGreaterThan(0);
  });

  it('scales reading speed cleanly across pace presets and formats comparison labels', () => {
    const avgMs = estimateHumanReadingMs('あ'.repeat(50), 'modern_jp', READING_PACE_PRESETS.average.multiplier);
    const fastMs = estimateHumanReadingMs('あ'.repeat(50), 'modern_jp', READING_PACE_PRESETS.kyotsu_fast.multiplier);
    const carefulMs = estimateHumanReadingMs('あ'.repeat(50), 'modern_jp', READING_PACE_PRESETS.deep_careful.multiplier);

    expect(fastMs).toBeLessThan(avgMs);
    expect(carefulMs).toBeGreaterThan(avgMs);
    expect(formatReadingPaceLabel('modern_jp', 'average')).toBe('約500字/分');
    expect(formatReadingPaceLabel('modern_jp', 'kyotsu_fast')).toBe('約650字/分');
    expect(formatReadingPaceLabel('english', 'compare_fast')).toContain('180');
    expect(formatReadingPaceLabel('english', 'compare_fast')).toContain('234');
  });

  it('reads the target phrase with eyes FIRST (no mark while reading) and only then draws the mark front-to-back', () => {
    const readingSegments: PixelReadingSegment[] = [
      // Rightmost column: chars 0..20
      {
        blockId: 'p1',
        startChar: 0,
        endChar: 20,
        x1: 300,
        y1: 40,
        x2: 300,
        y2: 240,
        direction: 'vertical',
      },
      // Second column: chars 20..40
      {
        blockId: 'p1',
        startChar: 20,
        endChar: 40,
        x1: 260,
        y1: 40,
        x2: 260,
        y2: 240,
        direction: 'vertical',
      },
    ];

    const timeline = buildSmoothReadingTimeline({
      readingSegments,
      subject: 'modern_jp',
      speedMultiplier: 1.0,
      targets: [
        {
          annotationId: 'ann_wavy',
          blockId: 'p1',
          startChar: 22,
          endChar: 36,
          rects: [{ x: 250, y: 60, width: 20, height: 140 }],
          unionRect: { x: 250, y: 60, width: 20, height: 140 },
          direction: 'vertical',
          quote: '知的な洗練であると信じられている',
        },
      ],
    });

    expect(timeline.spans.length).toBeGreaterThanOrEqual(3);
    expect(timeline.reveals.length).toBe(1);
    const rev = timeline.reveals[0];

    // 1. In column 1 (chars 0..20): reading with eyes only -> mark is 0
    const col1Read = sampleSmoothTimelineAtTime(timeline, 200);
    expect(col1Read?.x).toBeCloseTo(300, 1);
    expect(col1Read?.isMarking).toBe(false);
    expect(col1Read?.annotationProgress?.get('ann_wavy')).toBe(0);

    // 2. Halfway through reading the target phrase in column 2 (chars 22..36):
    //    Human is STILL reading the sentence for the first time -> mark MUST STILL BE 0 (not marking while reading!)
    const col2ReadSpan = timeline.spans.find((s) => s.kind === 'read' && s.startChar === 20)!;
    const midReadCol2 = sampleSmoothTimelineAtTime(
      timeline,
      (col2ReadSpan.startMs + col2ReadSpan.endMs) / 2,
    );
    expect(midReadCol2?.x).toBeCloseTo(260, 1);
    expect(midReadCol2?.isMarking).toBe(false);
    expect(midReadCol2?.annotationProgress?.get('ann_wavy')).toBe(0);

    // 3. Only AFTER reading char 36 does the human enter the 'mark' phase [rev.startMs, rev.endMs]
    expect(rev.startMs).toBeGreaterThanOrEqual(col2ReadSpan.endMs);
    const midMarkTime = (rev.startMs + rev.endMs) / 2;
    const midMark = sampleSmoothTimelineAtTime(timeline, midMarkTime);
    expect(midMark?.isMarking).toBe(true);
    expect(midMark?.x).toBeCloseTo(260, 1);
    const midP = midMark?.annotationProgress?.get('ann_wavy') ?? 0;
    expect(midP).toBeGreaterThan(0.2);
    expect(midP).toBeLessThan(0.8);

    // 4. After finishing the timeline: mark reaches 1.0 and isMarking returns to false
    const done = sampleSmoothTimelineAtTime(timeline, timeline.totalMs + 20);
    expect(done?.finished).toBe(true);
    expect(done?.isMarking).toBe(false);
    expect(done?.annotationProgress?.get('ann_wavy')).toBe(1);
    expect(timeline.endCursor?.blockId).toBe('p1');
    expect(timeline.endCursor?.charIndex).toBe(36);
  });

  it('draws connector arrows only after reading the target phrase and resolves scrolled prevCursor positions', () => {
    const scrolledSegments: PixelReadingSegment[] = [
      {
        blockId: 'p1',
        startChar: 0,
        endChar: 30,
        x1: 180,
        y1: 50,
        x2: 480,
        y2: 50,
        direction: 'horizontal',
      },
    ];

    const timeline = buildSmoothReadingTimeline({
      readingSegments: scrolledSegments,
      subject: 'english',
      speedMultiplier: 1.0,
      prevCursor: { blockId: 'p1', charIndex: 10, x: 999, y: 999 }, // stale pre-scroll pixel coords!
      targets: [
        {
          annotationId: 'ann_arrow',
          blockId: 'p1',
          startChar: 18,
          endChar: 26,
          rects: [{ x: 360, y: 40, width: 80, height: 20 }],
          unionRect: { x: 360, y: 40, width: 80, height: 20 },
          toRect: { x: 190, y: 40, width: 60, height: 20 },
          direction: 'horizontal',
          quote: 'this gap',
          isConnector: true,
        },
      ],
    });

    // Starting eye X should be re-resolved to scrolled segment char 10 (180 + 300*(10/30) = 280), NOT stale 999!
    const atZero = sampleSmoothTimelineAtTime(timeline, 0);
    expect(atZero?.x).toBeCloseTo(280, 1);

    // Connector must stay 0 while reading up to char 26, then reach 1 at totalMs
    expect(atZero?.annotationProgress?.get('ann_arrow')).toBe(0);
    const atEnd = sampleSmoothTimelineAtTime(timeline, timeline.totalMs);
    expect(atEnd?.annotationProgress?.get('ann_arrow')).toBe(1);
  });

  it('extends continuous reading through forward toTarget (A ⇔ B) so relation draws only after both A and B are read', () => {
    const readingSegments: PixelReadingSegment[] = [
      {
        blockId: 'p2',
        startChar: 0,
        endChar: 60,
        x1: 240,
        y1: 40,
        x2: 240,
        y2: 340,
        direction: 'vertical',
      },
    ];

    const timeline = buildSmoothReadingTimeline({
      readingSegments,
      subject: 'modern_jp',
      speedMultiplier: 1.0,
      targets: [
        {
          annotationId: 'ann_underline_A',
          blockId: 'p2',
          startChar: 10,
          endChar: 20,
          rects: [{ x: 230, y: 90, width: 20, height: 50 }],
          unionRect: { x: 230, y: 90, width: 20, height: 50 },
          direction: 'vertical',
          quote: '回り道を強いられる摩擦',
        },
        {
          annotationId: 'ann_relation_AB',
          blockId: 'p2',
          startChar: 10,
          endChar: 20,
          toBlockId: 'p2',
          toStartChar: 45,
          toEndChar: 55,
          rects: [{ x: 230, y: 90, width: 20, height: 50 }],
          unionRect: { x: 230, y: 90, width: 20, height: 50 },
          toRect: { x: 230, y: 265, width: 20, height: 50 },
          direction: 'vertical',
          quote: '回り道を強いられる摩擦',
          isConnector: true,
        },
      ],
    });

    // End cursor must reach char 55 (end of B), not stop at char 20!
    expect(timeline.endCursor?.charIndex).toBe(55);

    const revA = timeline.reveals.find((r) => r.annotationId === 'ann_underline_A')!;
    const revRel = timeline.reveals.find((r) => r.annotationId === 'ann_relation_AB')!;
    expect(revRel.startMs).toBeGreaterThan(revA.endMs);

    // At a moment right after A is read (revA.endMs + 50ms), A is 1.0 but A⇔B relation is still 0!
    const afterABeforeB = sampleSmoothTimelineAtTime(timeline, revA.endMs + 50);
    expect(afterABeforeB?.annotationProgress?.get('ann_underline_A')).toBe(1);
    expect(afterABeforeB?.annotationProgress?.get('ann_relation_AB')).toBe(0);

    // At totalMs, both A and A⇔B relation are 1.0
    const finished = sampleSmoothTimelineAtTime(timeline, timeline.totalMs);
    expect(finished?.annotationProgress?.get('ann_underline_A')).toBe(1);
    expect(finished?.annotationProgress?.get('ann_relation_AB')).toBe(1);
  });

  it('adjusts post-reading pause and pencil stroke speed via pencilTempo and synthesizes reading tracks for custom images', () => {
    expect(PENCIL_TEMPO_PRESETS.careful.pauseMs).toBeGreaterThan(
      PENCIL_TEMPO_PRESETS.crisp.pauseMs,
    );

    const segs: PixelReadingSegment[] = [
      {
        blockId: 'p1',
        startChar: 0,
        endChar: 20,
        x1: 100,
        y1: 50,
        x2: 400,
        y2: 50,
        direction: 'horizontal',
      },
    ];
    const target = {
      annotationId: 'ann_1',
      blockId: 'p1',
      startChar: 5,
      endChar: 15,
      rects: [{ x: 175, y: 40, width: 150, height: 20 }],
      unionRect: { x: 175, y: 40, width: 150, height: 20 },
      direction: 'horizontal' as const,
      quote: 'However, this',
    };

    const carefulTl = buildSmoothReadingTimeline({
      readingSegments: segs,
      targets: [target],
      subject: 'english',
      pencilTempo: 'careful',
    });
    const crispTl = buildSmoothReadingTimeline({
      readingSegments: segs,
      targets: [target],
      subject: 'english',
      pencilTempo: 'crisp',
    });

    // Careful tempo waits longer after reading before starting the pencil stroke, and takes longer to draw
    expect(carefulTl.reveals[0].startMs).toBeGreaterThan(crispTl.reveals[0].startMs);
    expect(carefulTl.totalMs).toBeGreaterThan(crispTl.totalMs);

    const synth = synthesizeReadingTrackFromAnnotations({
      blocks: [{ id: 'p1', text: 'あ'.repeat(90) }],
      anchors: [{ blockId: 'p1', box_2d: [80, 720, 460, 760] }],
      defaultDirection: 'vertical',
    });
    expect(synth.length).toBeGreaterThanOrEqual(2);
    expect(synth[0].direction).toBe('vertical');
  });

  it('skips irrelevant distant paragraphs cleanly via smooth curved glides (never teleporting!)', () => {
    const segs: PixelReadingSegment[] = [
      { blockId: 'p1', startChar: 0, endChar: 40, x1: 420, y1: 40, x2: 420, y2: 240, direction: 'vertical' },
      { blockId: 'p1', startChar: 40, endChar: 80, x1: 380, y1: 40, x2: 380, y2: 240, direction: 'vertical' },
      { blockId: 'p2', startChar: 0, endChar: 50, x1: 320, y1: 40, x2: 320, y2: 240, direction: 'vertical' },
      { blockId: 'p3', startChar: 0, endChar: 60, x1: 260, y1: 40, x2: 260, y2: 240, direction: 'vertical' },
    ];

    // Step 1 marks p1 chars 10..25 -> reads p1 0..25
    const step1 = buildSmoothReadingTimeline({
      readingSegments: segs,
      subject: 'modern_jp',
      targets: [
        {
          annotationId: 'a1',
          blockId: 'p1',
          startChar: 10,
          endChar: 25,
          rects: [{ x: 410, y: 90, width: 20, height: 75 }],
          unionRect: { x: 410, y: 90, width: 20, height: 75 },
          direction: 'vertical',
          quote: '通説の主張',
        },
      ],
    });
    expect(step1.endPassageFrontier).toEqual({ blockId: 'p1', charIndex: 25 });

    // Step 2 marks p3 chars 15..35 -> skips unmentioned p2 cleanly, gliding smoothly (curved Bezier!) to p3!
    const step2 = buildSmoothReadingTimeline({
      readingSegments: segs,
      subject: 'modern_jp',
      prevCursor: step1.endCursor,
      passageFrontier: step1.endPassageFrontier,
      targets: [
        {
          annotationId: 'a2',
          blockId: 'p3',
          startChar: 15,
          endChar: 35,
          rects: [{ x: 250, y: 100, width: 20, height: 80 }],
          unionRect: { x: 250, y: 100, width: 20, height: 80 },
          direction: 'vertical',
          quote: '筆者の最終結論',
        },
      ],
    });

    const readSpans = step2.spans.filter((s) => s.kind === 'read' && s.blockId);
    // Does not waste time crawling over unmentioned p2
    expect(readSpans.some((s) => s.blockId === 'p2')).toBe(false);
    // Target p3 IS read smoothly from char 0..35
    expect(readSpans.some((s) => s.blockId === 'p3' && s.startChar === 0)).toBe(true);
    expect(step2.endPassageFrontier).toEqual({ blockId: 'p3', charIndex: 35 });

    // Transition from p1 endCursor to p3 MUST start at p1's exact pixel & glide smoothly via curved Bezier!
    const firstSpan = step2.spans[0];
    expect(firstSpan.kind).toBe('glide');
    expect(firstSpan.fromX).toBeCloseTo(420, 1);
    expect(firstSpan.toX).toBeCloseTo(260, 1);
    expect(firstSpan.endMs - firstSpan.startMs).toBeGreaterThanOrEqual(180);
    expect(firstSpan.ctrlX).toBeDefined();
    expect(firstSpan.ctrlY).toBeDefined();
  });
});
