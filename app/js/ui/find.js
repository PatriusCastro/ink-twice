// Search results: pages that answer, each with a picture of the place where it does.
import { locate } from '../core/search.js';
import { drawInk, drawPaper, showsPdf, textRuns } from '../core/render.js';
import { index } from '../data/search.js';
import * as store from '../data/store.js';
import { Backdrop } from './backdrop.js';
import { label } from './icons.js';
import { $, el } from './kit.js';
import { picturesFor } from './pictures.js';

const STEP = 24; // results added at a time
const W = 340, H = 124; // a result's picture in CSS pixels, as in styles.css
const LAYERS = ['notes', 'memory'];

/** Everything readable on a page, in groups that share a layer. */
async function groupsOf({ book, pageId }, texts) {
  const page = await store.getPage(pageId);
  if (!page) return null;
  const groups = page.objects.filter((o) => o.type === 'text').map((o) => ({ runs: textRuns(o), layer: o.layer }));
  const b = page.background;
  if (b) {
    if (!texts.has(b.fileId)) texts.set(b.fileId, store.getText(b.fileId));
    groups.push({ runs: (await texts.get(b.fileId))?.pages[b.index] ?? [], layer: 0 });
  }
  const read = (await store.getReading(pageId))?.lines ?? [];
  for (const layer of [0, 1]) groups.push({ runs: read.filter((r) => (r.layer ?? 0) === layer), layer });
  for (const e of book.outline) if (e.pageId === pageId) groups.push({ runs: [{ text: e.title, box: null }], layer: 0 });
  return { page, groups };
}

export class Find {
  /** onOpen(book, { page, boxes, layer }) opens a result. */
  constructor({ onOpen }) {
    this.onOpen = onOpen;
    this.root = $('#found');
    this.hits = el('div', 'hits');
    this.more = el('button', 'wide');
    this.more.innerHTML = label('down', 'Show more');
    this.more.onclick = () => this.add();
    this.root.append(this.hits, this.more);
  }

  /** Gets the index ready while the person is still deciding what to type. */
  warm() { index().catch(() => {}); }

  /** Shows the pages for a query. Resolves to what was found, or null if another search began meanwhile. */
  async run(query) {
    const turn = (this.turn = {}), at = await index();
    if (this.turn !== turn) return null;
    const got = at.find(query);
    this.clear();
    Object.assign(this, { turn, query, pages: got.pages, shown: 0, texts: new Map(), pdfs: new Backdrop(), queue: Promise.resolve() });
    this.add();
    return { ...got, unread: at.unread };
  }

  clear() {
    this.turn = null;
    this.pdfs?.close();
    this.pdfs = this.texts = null;
    for (const c of this.hits.querySelectorAll('canvas')) c.width = c.height = 0;
    this.hits.replaceChildren();
    this.more.hidden = true;
  }

  add() {
    const next = this.pages.slice(this.shown, this.shown + STEP), turn = this.turn;
    this.shown += next.length;
    this.more.hidden = this.shown >= this.pages.length;
    this.hits.append(...next.map((hit) => {
      const b = el('button', 'hit'), words = el('span', 'said'), c = el('canvas');
      c.width = c.height = 0;
      words.append(el('strong', '', hit.book.title), el('em', '', `Page ${hit.i + 1}`), el('span', 'near'));
      b.append(c, words);
      b.onclick = () => this.onOpen(hit.book, b.at ?? { page: hit.pageId, boxes: [], layer: 0 });
      this.queue = this.queue.then(() => this.turn === turn && this.draw(b, hit, turn)).catch(() => {}); // one at a time, best first
      return b;
    }));
  }

  /** Finds the words on the page and draws what is around them. */
  async draw(b, hit, turn) {
    const got = await groupsOf(hit, this.texts);
    if (!got || this.turn !== turn) return;
    const { page, groups } = got, { boxes, layer, snippet } = locate(groups, this.query), mode = LAYERS[layer];
    b.at = { page: hit.pageId, boxes, layer };
    b.querySelector('.near').append(snippet[0], el('mark', '', snippet[1]), snippet[2]);
    if (layer) b.querySelector('em').textContent += ', from memory';
    const [x0, y0, x1, y1] = boxes[0] ?? [0, 0, page.w, 90], w = Math.min(page.w, Math.max(300, (x1 - x0) * 1.3)), h = w * H / W;
    const left = Math.max(0, Math.min((x0 + x1 - w) / 2, page.w - w)), top = Math.max(0, Math.min((y0 + y1 - h) / 2, page.h - h)), clip = [left, top, left + w, top + h], k = (W / w) * Math.min(2, devicePixelRatio || 1);
    const pdf = showsPdf(page, mode) ? await this.pdfs.render(page, k, clip).catch(() => null) : null, pics = await picturesFor(page, k, mode);
    if (this.turn === turn) {
      const c = b.querySelector('canvas'), ctx = c.getContext('2d');
      c.width = Math.round(w * k); c.height = Math.round(h * k);
      ctx.setTransform(k, 0, 0, k, -left * k, -top * k);
      drawPaper(ctx, page, mode);
      if (pdf) ctx.drawImage(pdf, left, top, w, h);
      drawInk(ctx, page, { mode, view: clip, pics: pics.of });
      paintMarks(ctx, boxes);
    }
    pics.free();
    if (pdf) pdf.width = pdf.height = 0;
  }
}

/** Marks found words, on a result's picture and on the page it opens. ctx is in page points. */
export function paintMarks(ctx, boxes) {
  ctx.fillStyle = '#ffce3a73';
  ctx.strokeStyle = '#d4145a';
  ctx.lineWidth = 1.2;
  for (const [x0, y0, x1, y1] of boxes) {
    ctx.beginPath();
    ctx.rect(x0 - 2, y0 - 1, x1 - x0 + 4, y1 - y0 + 2);
    ctx.fill();
    ctx.stroke();
  }
}
