import type { PageImageData } from '@shared/types.ts';

const MAX_DIMENSION = 1600;

/**
 * Lightweight image-only renderer. Kept separate from PDF.js so that PNG/JPG
 * uploads never depend on the large (and optionally lazy-loaded) PDF chunk.
 */
export async function renderImageFile(file: File, pageIndex: number): Promise<PageImageData> {
  const dataUrl = await readFileAsDataUrl(file);
  const img = await loadImage(dataUrl);

  const scale = Math.min(1, MAX_DIMENSION / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return {
      pageIndex,
      dataUrl: canvas.toDataURL('image/png'),
      width,
      height,
      label: file.name,
    };
  }

  return {
    pageIndex,
    dataUrl,
    width: img.naturalWidth,
    height: img.naturalHeight,
    label: file.name,
  };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`ファイルの読み込みに失敗しました: ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('画像のデコードに失敗しました。'));
    img.src = src;
  });
}
