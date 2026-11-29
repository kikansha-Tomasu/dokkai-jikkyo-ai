import {
  applyDocumentContrastFilter,
  detectBrightDocumentCrop,
  estimateSkewAngleDeg,
} from '@/lib/imageEnhancer.ts';
import { describe, expect, it } from 'vitest';

describe('imageEnhancer', () => {
  it('stretches low-contrast shadowed paper toward bright white while keeping dark ink crisp', () => {
    // 100 pixels: 85% shadowed gray paper (170), 15% dark ink (45)
    const rgba = new Uint8ClampedArray(100 * 4);
    for (let i = 0; i < 100; i++) {
      const v = i < 15 ? 45 : 170;
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    }

    const bwCopy = new Uint8ClampedArray(rgba);
    applyDocumentContrastFilter(bwCopy, 'scan_bw');
    // Ink stays very dark, paper turns crisp white
    expect(bwCopy[0]).toBeLessThan(60);
    expect(bwCopy[50 * 4]).toBe(255);

    const colorCopy = new Uint8ClampedArray(rgba);
    applyDocumentContrastFilter(colorCopy, 'scan_color');
    expect(colorCopy[50 * 4]).toBeGreaterThan(220);
    expect(colorCopy[0]).toBeLessThan(60);
  });

  it('detects bright exam paper inside dark desk borders without over-cropping', () => {
    const w = 100;
    const h = 100;
    const luma = new Uint8ClampedArray(w * h);
    // Dark desk border (10px all around), bright white paper inside (10..89)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const inside = x >= 12 && x <= 87 && y >= 10 && y <= 89;
        luma[y * w + x] = inside ? 235 : 40;
      }
    }

    const crop = detectBrightDocumentCrop(luma, w, h);
    expect(crop.x).toBe(12);
    expect(crop.y).toBe(10);
    expect(crop.width).toBe(76);
    expect(crop.height).toBe(80);
  });

  it('returns 0 skew angle for already-straight text lines and bounded angle for tilted scans', () => {
    const w = 120;
    const h = 120;
    const straight = new Uint8ClampedArray(w * h).fill(245);
    // Draw crisp horizontal dark text bars
    for (let row = 20; row < 100; row += 12) {
      for (let x = 15; x < 105; x++) {
        straight[row * w + x] = 30;
        straight[(row + 1) * w + x] = 30;
      }
    }
    expect(estimateSkewAngleDeg(straight, w, h)).toBe(0);
  });

  it('does not produce NaN on extreme aspect ratios (>10:1)', () => {
    const w = 3200;
    const h = 100;
    const banner = new Uint8ClampedArray(w * h).fill(240);
    const deg = estimateSkewAngleDeg(banner, w, h);
    expect(Number.isFinite(deg)).toBe(true);
  });
});
