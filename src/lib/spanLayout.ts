export interface SpanAnchorRequest {
  id: string;
  quote: string;
  occurrence?: number;
  isPreUnderline?: boolean;
  underlineLabel?: string;
}

export interface ResolvedSpan {
  id: string;
  start: number;
  end: number;
  isPreUnderline?: boolean;
  underlineLabel?: string;
}

export interface TextSegment {
  text: string;
  start: number;
  end: number;
  anchorIds: string[];
  preUnderlineLabels: string[];
  /** Anchor IDs whose span starts at this exact segment */
  startingUnderlineLabels: Array<{ id: string; label: string }>;
}

/**
 * Finds the start/end index of `quote` inside `text` at the given 0-based `occurrence`.
 * Falls back gracefully to first occurrence or whitespace-collapsed matching if exact match fails.
 */
export function findQuoteRange(
  text: string,
  quote: string,
  occurrence = 0,
): { start: number; end: number } | null {
  if (!text || !quote) return null;

  let searchFrom = 0;
  let foundCount = 0;
  let firstMatch = -1;

  while (searchFrom < text.length) {
    const idx = text.indexOf(quote, searchFrom);
    if (idx === -1) break;
    if (firstMatch === -1) firstMatch = idx;
    if (foundCount === occurrence) {
      return { start: idx, end: idx + quote.length };
    }
    foundCount++;
    searchFrom = idx + 1;
  }

  if (firstMatch !== -1) {
    return { start: firstMatch, end: firstMatch + quote.length };
  }

  // Fallback: trimmed quote
  const trimmed = quote.trim();
  if (trimmed && trimmed !== quote) {
    const idx = text.indexOf(trimmed);
    if (idx !== -1) {
      return { start: idx, end: idx + trimmed.length };
    }
  }

  // Fallback: prefix match (for slightly paraphrased or trailing-punctuation-mismatched quotes)
  if (trimmed.length >= 6) {
    const head = trimmed.slice(0, Math.min(12, trimmed.length));
    const idx = text.indexOf(head);
    if (idx !== -1) {
      return {
        start: idx,
        end: Math.min(text.length, idx + trimmed.length),
      };
    }
  }

  return null;
}

/**
 * Deterministically splits `text` into non-overlapping atomic segments so arbitrary
 * overlapping annotations can all share exact DOM character geometry without breaking nesting.
 */
export function buildTextSegments(
  text: string,
  requests: SpanAnchorRequest[],
): { segments: TextSegment[]; resolved: ResolvedSpan[] } {
  if (!text) {
    return { segments: [], resolved: [] };
  }

  const resolved: ResolvedSpan[] = [];
  for (const req of requests) {
    const range = findQuoteRange(text, req.quote, req.occurrence ?? 0);
    if (range && range.end > range.start) {
      resolved.push({
        id: req.id,
        start: range.start,
        end: range.end,
        isPreUnderline: req.isPreUnderline,
        underlineLabel: req.underlineLabel,
      });
    }
  }

  if (resolved.length === 0) {
    return {
      segments: [
        {
          text,
          start: 0,
          end: text.length,
          anchorIds: [],
          preUnderlineLabels: [],
          startingUnderlineLabels: [],
        },
      ],
      resolved,
    };
  }

  const boundarySet = new Set<number>([0, text.length]);
  for (const span of resolved) {
    boundarySet.add(span.start);
    boundarySet.add(span.end);
  }
  const boundaries = Array.from(boundarySet).sort((a, b) => a - b);

  const segments: TextSegment[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    if (end <= start) continue;

    const anchorIds: string[] = [];
    const preUnderlineLabels: string[] = [];
    const startingUnderlineLabels: Array<{ id: string; label: string }> = [];

    for (const span of resolved) {
      if (span.start <= start && span.end >= end) {
        anchorIds.push(span.id);
        if (span.isPreUnderline && span.underlineLabel) {
          preUnderlineLabels.push(span.underlineLabel);
          if (span.start === start) {
            startingUnderlineLabels.push({ id: span.id, label: span.underlineLabel });
          }
        }
      }
    }

    segments.push({
      text: text.slice(start, end),
      start,
      end,
      anchorIds,
      preUnderlineLabels,
      startingUnderlineLabels,
    });
  }

  return { segments, resolved };
}
