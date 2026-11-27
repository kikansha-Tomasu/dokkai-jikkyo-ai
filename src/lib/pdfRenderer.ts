import type { PageImageData } from '@shared/types.ts';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MAX_DIMENSION = 1600;
const MAX_PDF_PAGES = 6;

/**
 * Converts uploaded PDF or image files into normalized PNG/JPEG PageImageData objects
 * ready for both browser canvas display and Gemini multimodal bounding-box analysis.
 */
export async function filesToPageImages(files: File[]): Promise<PageImageData[]> {
  const pages: PageImageData[] = [];

  for (const file of files) {
    if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
      const pdfPages = await renderPdfToImages(file, pages.length);
      pages.push(...pdfPages);
    } else if (file.type.startsWith('image/')) {
      const imgPage = await renderImageFile(file, pages.length);
      pages.push(imgPage);
    }
  }

  return pages.map((p, idx) => ({ ...p, pageIndex: idx }));
}

async function renderPdfToImages(file: File, startIndex: number): Promise<PageImageData[]> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdf = await loadingTask.promise;
  const pageCount = Math.min(pdf.numPages, MAX_PDF_PAGES);
  const results: PageImageData[] = [];

  for (let i = 1; i <= pageCount; i++) {
    const page = await pdf.getPage(i);
    const baseViewport = page.getViewport({ scale: 1 });
    const targetScale = Math.min(
      2.2,
      MAX_DIMENSION / Math.max(baseViewport.width, baseViewport.height),
    );
    const viewport = page.getViewport({ scale: Math.max(1.2, targetScale) });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvas, canvasContext: ctx, viewport }).promise;

    results.push({
      pageIndex: startIndex + results.length,
      dataUrl: canvas.toDataURL('image/png'),
      width: canvas.width,
      height: canvas.height,
      label: `${file.name} — p.${i}`,
    });
  }

  return results;
}

async function renderImageFile(file: File, pageIndex: number): Promise<PageImageData> {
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
