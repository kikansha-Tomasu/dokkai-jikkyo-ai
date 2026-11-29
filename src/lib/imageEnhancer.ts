/**
 * Client-side document image enhancement engine for webcam captures and uploaded exam photos:
 * - Automatic tilt/skew angle detection via horizontal/vertical text-line projection variance
 * - Rotation / deskew straightening
 * - Smart contrast stretching & shadow suppression (white-paper normalization)
 * - Clean high-contrast B&W OCR mode
 */

export type DocumentEnhancePreset = 'original' | 'scan_color' | 'scan_bw';

export interface EnhanceOptions {
  preset: DocumentEnhancePreset;
  /** Manual fine rotation in degrees (-12..+12) plus optional 90-degree turns */
  rotationDeg: number;
  /** Automatically trim uniform dark desk margins around bright paper */
  autoTrimMargins: boolean;
}

/**
 * Estimates small tilt angle (in degrees, range [-6, +6]) from grayscale pixel data
 * by maximizing the variance of row & column brightness projections (Radon-like profile).
 * Text lines aligned horizontally or vertically produce sharper projection peaks!
 */
export function estimateSkewAngleDeg(
  luma: Uint8ClampedArray,
  width: number,
  height: number,
): number {
  if (width < 40 || height < 40) return 0;

  // Downsample to a fast analysis grid (~160px wide) without ever indexing out of bounds
  const step = Math.max(1, Math.floor(Math.max(width, height) / 160));
  const sw = Math.floor(width / step);
  const sh = Math.floor(height / step);
  if (sw < 4 || sh < 4) return 0;

  // Build binary ink mask (dark pixels relative to mean)
  let sum = 0;
  const grid = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const val = luma[y * step * width + x * step];
      grid[y * sw + x] = val;
      sum += val;
    }
  }
  const threshold = (sum / (sw * sh)) * 0.84;

  let bestAngle = 0;
  let bestScore = -1;
  let zeroScore = 0;
  const cx = sw / 2;
  const cy = sh / 2;

  for (let deg = -6; deg <= 6; deg += 0.5) {
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rowCounts = new Float32Array(sh);
    const colCounts = new Float32Array(sw);

    for (let y = 0; y < sh; y++) {
      const dy = y - cy;
      for (let x = 0; x < sw; x++) {
        if (grid[y * sw + x] >= threshold) continue;
        const dx = x - cx;
        const rx = Math.round(dx * cos - dy * sin + cx);
        const ry = Math.round(dx * sin + dy * cos + cy);
        if (rx >= 0 && rx < sw && ry >= 0 && ry < sh) {
          rowCounts[ry] += 1;
          colCounts[rx] += 1;
        }
      }
    }

    const score = computeVariance(rowCounts) + computeVariance(colCounts);
    if (deg === 0) {
      zeroScore = score;
    }
    if (score > bestScore) {
      bestScore = score;
      bestAngle = deg;
    }
  }

  // Only deskew if angle is >= 1.0 deg AND improves sharpness significantly (> 4%) over 0 deg
  if (Math.abs(bestAngle) < 1.0 || bestScore <= zeroScore * 1.04) {
    return 0;
  }
  return bestAngle;
}

function computeVariance(arr: Float32Array): number {
  if (arr.length === 0) return 0;
  let mean = 0;
  for (let i = 0; i < arr.length; i++) mean += arr[i];
  mean /= arr.length;
  let v = 0;
  for (let i = 0; i < arr.length; i++) {
    const d = arr[i] - mean;
    v += d * d;
  }
  return v / arr.length;
}

/**
 * Pure pixel-level document contrast / shadow-removal / B&W filter operating on RGBA ImageData buffer.
 * Works identically in browser and Node/Vitest unit tests!
 */
export function applyDocumentContrastFilter(
  rgba: Uint8ClampedArray,
  preset: DocumentEnhancePreset,
): void {
  if (preset === 'original') return;

  // Estimate 5th and 92nd percentile luminance via 256-bin histogram for robust shadow suppression
  const hist = new Uint32Array(256);
  const pixelCount = Math.floor(rgba.length / 4);
  if (pixelCount === 0) return;

  for (let i = 0; i < rgba.length; i += 4) {
    const y = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
    hist[y]++;
  }

  let acc = 0;
  let low = 0;
  let high = 255;
  const lowTarget = pixelCount * 0.03;
  const highTarget = pixelCount * 0.88;

  for (let b = 0; b < 256; b++) {
    acc += hist[b];
    if (low === 0 && acc >= lowTarget) low = b;
    if (acc >= highTarget) {
      high = b;
      break;
    }
  }

  const span = Math.max(24, high - low);

  if (preset === 'scan_color') {
    for (let i = 0; i < rgba.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        const stretched = ((rgba[i + c] - low) / span) * 255;
        // Gentle S-curve lifts off-white paper cleanly to pure paper while keeping red/blue ink crisp
        const clamped = Math.max(0, Math.min(255, stretched));
        const lifted = clamped > 185 ? Math.min(255, clamped + (clamped - 185) * 0.55) : clamped * 0.96;
        rgba[i + c] = Math.round(Math.max(0, Math.min(255, lifted)));
      }
    }
    return;
  }

  // scan_bw: crisp high-contrast black-ink on white paper optimized for OCR & overlay readability
  for (let i = 0; i < rgba.length; i += 4) {
    const luma = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    const norm = Math.max(0, Math.min(1, (luma - low) / span));
    // Steep sigmoid around 0.62 pushes paper background cleanly to 255 and keeps anti-aliased dark kanji crisp
    const sharpened = norm > 0.72 ? 1 : norm < 0.34 ? norm * 0.45 : (norm - 0.34) / 0.38;
    const out = Math.round(Math.max(0, Math.min(255, sharpened * 255)));
    rgba[i] = out;
    rgba[i + 1] = out;
    rgba[i + 2] = out;
  }
}

/**
 * Finds bounding crop box removing dark outer desk borders surrounding a bright sheet of paper.
 */
export function detectBrightDocumentCrop(
  luma: Uint8ClampedArray,
  width: number,
  height: number,
): { x: number; y: number; width: number; height: number } {
  const rowBrightRatio = new Float32Array(height);
  const colBrightRatio = new Float32Array(width);
  const brightCutoff = 135;

  for (let y = 0; y < height; y++) {
    let rowHits = 0;
    const rowStart = y * width;
    for (let x = 0; x < width; x++) {
      if (luma[rowStart + x] >= brightCutoff) {
        rowHits++;
        colBrightRatio[x] += 1;
      }
    }
    rowBrightRatio[y] = rowHits / width;
  }
  for (let x = 0; x < width; x++) {
    colBrightRatio[x] /= height;
  }

  const threshold = 0.28;
  let top = 0;
  let bottom = height - 1;
  let left = 0;
  let right = width - 1;

  while (top < height * 0.25 && rowBrightRatio[top] < threshold) top++;
  while (bottom > height * 0.75 && rowBrightRatio[bottom] < threshold) bottom--;
  while (left < width * 0.25 && colBrightRatio[left] < threshold) left++;
  while (right > width * 0.75 && colBrightRatio[right] < threshold) right--;

  const cw = right - left + 1;
  const ch = bottom - top + 1;
  // Never crop aggressively if detection looks uncertain
  if (cw < width * 0.45 || ch < height * 0.45) {
    return { x: 0, y: 0, width, height };
  }
  return { x: left, y: top, width: cw, height: ch };
}

/**
 * Browser Canvas pipeline: loads a dataUrl image, optionally auto-detects skew angle,
 * rotates/deskews, trims dark margins, and applies the chosen scan enhancement preset.
 */
export async function enhanceDocumentDataUrl(
  dataUrl: string,
  options: EnhanceOptions & { autoDeskew?: boolean },
): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  detectedSkewDeg: number;
}> {
  const img = await loadImageElement(dataUrl);
  const srcW = img.naturalWidth;
  const srcH = img.naturalHeight;

  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = srcW;
  baseCanvas.height = srcH;
  const baseCtx = baseCanvas.getContext('2d');
  if (!baseCtx) {
    return { dataUrl, width: srcW, height: srcH, detectedSkewDeg: 0 };
  }
  baseCtx.drawImage(img, 0, 0);

  const srcImageData = baseCtx.getImageData(0, 0, srcW, srcH);
  const srcLuma = extractLuma(srcImageData.data, srcW, srcH);

  let detectedSkewDeg = 0;
  if (options.autoDeskew) {
    detectedSkewDeg = estimateSkewAngleDeg(srcLuma, srcW, srcH);
  }

  const totalAngleDeg = options.rotationDeg + detectedSkewDeg;
  const rad = (totalAngleDeg * Math.PI) / 180;
  const absCos = Math.abs(Math.cos(rad));
  const absSin = Math.abs(Math.sin(rad));

  // Keep canvas size tight for small deskew angles; expand cleanly for 90-degree turns
  const isRightAngle = Math.abs(Math.round(options.rotationDeg / 90) * 90 - options.rotationDeg) < 0.1 && Math.abs(options.rotationDeg) >= 45;
  const rotW = isRightAngle ? Math.round(srcW * absCos + srcH * absSin) : srcW;
  const rotH = isRightAngle ? Math.round(srcW * absSin + srcH * absCos) : srcH;

  const workCanvas = document.createElement('canvas');
  workCanvas.width = rotW;
  workCanvas.height = rotH;
  const workCtx = workCanvas.getContext('2d');
  if (!workCtx) {
    return { dataUrl, width: srcW, height: srcH, detectedSkewDeg };
  }

  workCtx.fillStyle = '#FFFFFF';
  workCtx.fillRect(0, 0, rotW, rotH);
  workCtx.translate(rotW / 2, rotH / 2);
  workCtx.rotate(rad);
  workCtx.drawImage(img, -srcW / 2, -srcH / 2);
  workCtx.setTransform(1, 0, 0, 1, 0, 0);

  // Apply scan enhancement filter
  if (options.preset !== 'original') {
    const imgData = workCtx.getImageData(0, 0, rotW, rotH);
    applyDocumentContrastFilter(imgData.data, options.preset);
    workCtx.putImageData(imgData, 0, 0);
  }

  // Optional auto-trim dark margins
  let finalCanvas = workCanvas;
  if (options.autoTrimMargins) {
    const afterData = workCtx.getImageData(0, 0, rotW, rotH);
    const afterLuma = extractLuma(afterData.data, rotW, rotH);
    const crop = detectBrightDocumentCrop(afterLuma, rotW, rotH);
    if (crop.x > 0 || crop.y > 0 || crop.width < rotW || crop.height < rotH) {
      const cropped = document.createElement('canvas');
      cropped.width = crop.width;
      cropped.height = crop.height;
      const cCtx = cropped.getContext('2d');
      if (cCtx) {
        cCtx.drawImage(workCanvas, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
        finalCanvas = cropped;
      }
    }
  }

  return {
    dataUrl: finalCanvas.toDataURL('image/png'),
    width: finalCanvas.width,
    height: finalCanvas.height,
    detectedSkewDeg,
  };
}

function extractLuma(rgba: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h);
  for (let i = 0, p = 0; i < rgba.length; i += 4, p++) {
    out[p] = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
  }
  return out;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('画像の読み込みに失敗しました。'));
    img.src = src;
  });
}
