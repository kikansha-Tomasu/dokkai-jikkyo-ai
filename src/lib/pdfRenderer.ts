import type { PageImageData } from '@shared/types.ts';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MAX_DIMENSION = 1600;
const MAX_PDF_PAGES = 6;

/**
 * Renders one uploaded PDF into normalized PNG PageImageData objects ready for
 * both browser canvas display and multimodal bounding-box analysis.
 * This module is imported lazily by UploadWorkspace only when a PDF is chosen.
 */
export async function pdfFileToPageImages(
  file: File,
  startIndex: number,
): Promise<PageImageData[]> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdf = await loadingTask.promise;
  try {
    const pageCount = Math.min(pdf.numPages, MAX_PDF_PAGES);
    const results: PageImageData[] = [];

    for (let i = 1; i <= pageCount; i++) {
      const page = await pdf.getPage(i);
      try {
        const baseViewport = page.getViewport({ scale: 1 });
        const maxSide = Math.max(1, baseViewport.width, baseViewport.height);
        const targetScale = Math.min(2.2, MAX_DIMENSION / maxSide);
        const viewport = page.getViewport({ scale: Math.max(0.25, targetScale) });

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
      } finally {
        page.cleanup();
      }
    }

    return results;
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}
