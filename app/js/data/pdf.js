// Reading PDFs with PDF.js. Everything the rest of the app knows about a PDF
// comes from here: page sizes, pixels and text, all in our page points.
const at = (path) => new URL('../../vendor/pdfjs/' + path, import.meta.url).href;
const KEEP = 4; // parsed pages held per document, so zooming in does not parse again

let lib = null, worker = null;
async function engine() {
  lib ??= import('../../vendor/pdfjs/pdf.min.mjs').then((m) => {
    m.GlobalWorkerOptions.workerSrc = at('pdf.worker.min.mjs');
    m.GlobalWorkerOptions.rendererSrc = at('pdf.renderer.min.mjs'); // draws off the main thread, away from the pen
    return m;
  }).catch((e) => { lib = null; throw e; });
  const m = await lib;
  if (!worker || worker.destroyed) worker = new m.PDFWorker(); // shared by every document
  return m;
}

const SAY = {
  PasswordException: 'This PDF is locked with a password. Save a copy without the password, then import that.',
  InvalidPDFException: 'This file is damaged or is not a PDF. Try downloading it again.',
};

/** Opens a PDF from a Blob, reading only the parts it needs. Errors carry a message fit for the screen. */
export async function openPdf(blob) {
  const m = await engine();
  class Slices extends m.PDFDataRangeTransport {
    requestDataRange(begin, end) {
      blob.slice(begin, end).arrayBuffer().then((b) => this.onDataRange(begin, new Uint8Array(b)), () => task.destroy());
    }
  }
  const head = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
  const task = m.getDocument({
    range: new Slices(blob.size, head), worker, rangeChunkSize: 262144, disableAutoFetch: true, disableStream: true, verbosity: 0,
    cMapUrl: at('cmaps/'), standardFontDataUrl: at('standard_fonts/'), wasmUrl: at('wasm/'), iccUrl: at('iccs/'),
  });
  let doc;
  try { doc = await task.promise; } catch (e) {
    task.destroy();
    throw new Error(SAY[e?.name] ?? 'This PDF could not be opened. Try again, or try another copy of it.', { cause: e });
  }
  const recent = new Map();
  const pageOf = async (i) => {
    const page = recent.get(i) ?? await doc.getPage(i + 1);
    recent.delete(i);
    recent.set(i, page);
    if (recent.size > KEEP) { const [old, p] = recent.entries().next().value; recent.delete(old); p.cleanup(); }
    return page;
  };
  const view = (page, scale = 1, rotation = page.rotate) => page.getViewport({ scale, rotation });

  return {
    count: doc.numPages,

    async size(i) {
      const page = await doc.getPage(i + 1), v = view(page);
      return { w: round(v.width), h: round(v.height), rotate: turn(page.rotate) };
    },

    /**
     * Draws page i on canvas at scale pixels per point. clip [x0,y0,x1,y1] draws only that part.
     * idle() is awaited between slices of work, for browsers that must draw on the main thread.
     */
    async render(i, canvas, scale, clip = null, { signal, idle, rotate } = {}) {
      const page = await pageOf(i);
      signal?.throwIfAborted();
      const v = view(page, scale, rotate), [x0, y0, x1, y1] = clip ?? [0, 0, v.width / scale, v.height / scale];
      canvas.width = Math.max(1, Math.round((x1 - x0) * scale));
      canvas.height = Math.max(1, Math.round((y1 - y0) * scale));
      const job = page.render({ canvas, viewport: v, transform: clip ? [1, 0, 0, 1, -x0 * scale, -y0 * scale] : undefined });
      if (idle) job.onContinue = (go) => idle().then(go);
      const stop = () => job.cancel();
      signal?.addEventListener('abort', stop, { once: true });
      try { await job.promise; } finally { signal?.removeEventListener('abort', stop); }
    },

    /** The words on a page, with boxes in page points. Search uses these. */
    async text(i) {
      const page = await doc.getPage(i + 1), v = view(page), { items } = await page.getTextContent();
      return items.filter((t) => t.str?.trim()).map((t) => ({ text: t.str, box: runBox(t, (x, y) => v.convertToViewportPoint(x, y)) }));
    },

    /** The PDF's own outline as [{ title, index, level }], level from 1 to 4. Entries that lead nowhere are skipped. */
    async outline() {
      const out = [];
      const walk = async (items, level) => {
        for (const it of items ?? []) {
          if (out.length >= 2000) return;
          try {
            const [ref] = (typeof it.dest === 'string' ? await doc.getDestination(it.dest) : it.dest) ?? [], index = Number.isInteger(ref) ? ref : ref ? await doc.getPageIndex(ref) : -1;
            if (index >= 0 && index < doc.numPages && it.title?.trim()) out.push({ title: it.title.trim().replace(/\s+/g, ' ').slice(0, 200), index, level });
          } catch { /* a broken entry must not lose the rest */ }
          await walk(it.items, Math.min(4, level + 1));
        }
      };
      await walk(await doc.getOutline().catch(() => null), 1);
      return out;
    },

    close() { recent.clear(); return task.destroy(); },
  };
}

const round = (v) => Math.round(v * 100) / 100;
const turn = (r) => (((Math.round(r / 90) * 90) % 360) + 360) % 360;

/** A run's box on the page as seen: its corners in PDF space, mapped and measured. */
export function runBox({ transform: [a, b, c, d, e, f], width, height }, map) {
  const along = Math.hypot(a, b) || 1, up = Math.hypot(c, d) || 1;
  const wx = (a / along) * width, wy = (b / along) * width, hx = (c / up) * height, hy = (d / up) * height;
  const at = [[e, f], [e + wx, f + wy], [e + hx, f + hy], [e + wx + hx, f + wy + hy]].map(([x, y]) => map(x, y));
  const xs = at.map((p) => p[0]), ys = at.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(round);
}
