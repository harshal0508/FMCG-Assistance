/**
 * Memory-Only PDF Text-Layer Extractor with Coordinates
 *
 * Library used: `pdfjs-dist` (v4.10.38, legacy ESM build).
 * Strictly operates in-memory on Uint8Array buffers (never writes to disk or storage).
 * Extracts positioned text tokens per page (`x`, `y`, `width`, `height`, `str`).
 * Refuses PDFs with zero text layer (scanned / image-only PDFs) — does NOT run OCR.
 */

import { pathToFileURL } from 'node:url';
import path from 'node:path';

export interface PdfTextToken {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfTokenRow {
  pageNumber: number;
  y: number;
  tokens: PdfTextToken[];
  text: string;
}

export interface PdfPageTokens {
  pageNumber: number;
  tokens: PdfTextToken[];
  rows: PdfTokenRow[];
}

export class NoTextLayerPdfError extends Error {
  constructor() {
    super(
      'This PDF does not contain a readable text layer (scanned or image-only PDFs are not supported yet). Please upload a text-based PDF, XLSX, or CSV.'
    );
    this.name = 'NoTextLayerPdfError';
  }
}

let workerInitialized = false;

export function groupTokensIntoRows(
  pageNumber: number,
  tokens: PdfTextToken[],
  yTolerance = 3.5
): PdfTokenRow[] {
  const nonEmpty = tokens
    .filter((t) => t.str && t.str.trim().length > 0)
    .flatMap((t) => splitMultiSpacePdfItem(t))
    .map((t) => ({ ...t, str: t.str.replace(/\s+/g, ' ').trim() }));

  if (nonEmpty.length === 0) return [];

  // Sort top-to-bottom (higher Y is higher on page in PDF coordinates) then left-to-right (lower X)
  const sorted = [...nonEmpty].sort((a, b) => {
    const dy = b.y - a.y;
    if (Math.abs(dy) > yTolerance) return dy;
    return a.x - b.x;
  });

  const rows: { ySum: number; count: number; yRef: number; tokens: PdfTextToken[] }[] = [];

  for (const tok of sorted) {
    let matchedRow: (typeof rows)[number] | null = null;
    for (const r of rows) {
      if (Math.abs(r.yRef - tok.y) <= yTolerance) {
        matchedRow = r;
        break;
      }
    }
    if (matchedRow) {
      matchedRow.tokens.push(tok);
      matchedRow.ySum += tok.y;
      matchedRow.count += 1;
      matchedRow.yRef = matchedRow.ySum / matchedRow.count;
    } else {
      rows.push({
        ySum: tok.y,
        count: 1,
        yRef: tok.y,
        tokens: [tok],
      });
    }
  }

  return rows
    .sort((a, b) => b.yRef - a.yRef)
    .map((r) => {
      const ordered = r.tokens.sort((a, b) => a.x - b.x);
      return {
        pageNumber,
        y: r.yRef,
        tokens: ordered,
        text: ordered.map((t) => t.str).join(' '),
      };
    });
}

export function splitMultiSpacePdfItem(item: {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}): PdfTextToken[] {
  const raw = item.str;
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const totalLen = raw.length;
  if (!/\s{2,}/.test(trimmed) || totalLen === 0 || item.width <= 0) {
    return [{ str: trimmed, x: item.x, y: item.y, width: item.width, height: item.height }];
  }
  const parts: PdfTextToken[] = [];
  const re = /\S+(?: \S+)*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const seg = m[0];
    parts.push({
      str: seg,
      x: item.x + (m.index / totalLen) * item.width,
      y: item.y,
      width: (seg.length / totalLen) * item.width,
      height: item.height,
    });
  }
  return parts.length > 0
    ? parts
    : [{ str: trimmed, x: item.x, y: item.y, width: item.width, height: item.height }];
}

export async function extractPdfPagesFromBuffer(
  buffer: Buffer | Uint8Array,
  yTolerance = 3.5
): Promise<PdfPageTokens[]> {
  if (!workerInitialized) {
    // Preload the PDF.js worker module onto globalThis.pdfjsWorker so both Next.js NFT
    // (Vercel serverless functions) traces it and pdf.mjs never relies on a runtime
    // /*webpackIgnore: true*/ import(workerSrc) path lookup inside /var/task.
    if (!(globalThis as any).pdfjsWorker?.WorkerMessageHandler) {
      // @ts-expect-error pdfjs-dist does not ship .d.mts types for pdf.worker.mjs
      const workerMod = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
      (globalThis as any).pdfjsWorker = workerMod;
    }
    workerInitialized = true;
  }

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (!(globalThis as any).pdfjsWorker?.WorkerMessageHandler) {
    const workerAbsPath = path.join(
      process.cwd(),
      'node_modules',
      'pdfjs-dist',
      'legacy',
      'build',
      'pdf.worker.mjs'
    );
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(workerAbsPath).href;
  }

  const uint8 = Buffer.isBuffer(buffer)
    ? new Uint8Array(buffer)
    : buffer instanceof Uint8Array
    ? new Uint8Array(buffer)
    : new Uint8Array(buffer);

  const loadingTask = pdfjs.getDocument({
    data: uint8,
    useWorkerFetch: false,
    isEvalSupported: false,
    verbosity: 0,
  });

  const pdfDoc = await loadingTask.promise;
  const pages: PdfPageTokens[] = [];
  let totalMeaningfulTokens = 0;

  try {
    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();

      const tokens: PdfTextToken[] = [];
      for (const item of textContent.items as any[]) {
        if (!item || typeof item.str !== 'string') continue;
        const trimmed = item.str.trim();
        if (!trimmed) continue;

        const transform = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
        const x = Number(transform[4] || 0);
        const y = Number(transform[5] || 0);
        const splitTokens = splitMultiSpacePdfItem({
          str: item.str,
          x,
          y,
          width: Number(item.width || 0),
          height: Number(item.height || 0),
        });
        tokens.push(...splitTokens);
      }

      totalMeaningfulTokens += tokens.length;
      const rows = groupTokensIntoRows(pageNum, tokens, yTolerance);
      pages.push({ pageNumber: pageNum, tokens, rows });
    }
  } finally {
    await pdfDoc.destroy();
  }

  if (totalMeaningfulTokens === 0) {
    throw new NoTextLayerPdfError();
  }

  return pages;
}
