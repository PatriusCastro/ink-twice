// A notebook someone shared, to look at. It is never saved here, and asks again every 20 seconds
// whether it may still be shown.
import { cleanOp } from '../core/check.js';
import { hits, makeObject } from '../core/objects.js';
import { bookOf, contentsOf, merge, newState, valueOf } from '../core/sync.js';
import { pageToCanvas } from '../core/render.js';
import { api, download } from '../data/sync.js';
import * as store from '../data/store.js';
import { Backdrop } from './backdrop.js';
import { $, el, loading, waiting } from './kit.js';
import { picturesFor } from './pictures.js';
import { openWeb } from './platform.js';

const AGAIN = 20000, WIDE = 900; // ms, and the widest a page is shown, in CSS pixels
const local = (sha) => 'f' + sha;

export async function view(token) {
  const root = $('#viewer'), list = $('#sheets'), cards = new Map();
  const done = loading('Opening the shared notebook');
  root.hidden = false;
  document.body.classList.add('viewing');
  const from = new Backdrop(), files = new Map();
  let turn = Promise.resolve(), last = '';
  const need = (id) => { // each file once, held in memory only
    if (!files.has(id)) files.set(id, download(id.slice(1), async (sha) => (await api('GET', `/shared/${token}/files/${sha}`)).url).then((f) => f && store.lend(f)).catch(() => { files.delete(id); }));
    return files.get(id);
  };
  const draw = (card) => { turn = turn.then(async () => {
    const c = card.canvas, { page } = card;
    if (!card.seen || (card.drawn === page && c.width)) return;
    if (!card.drawn) card.fig.dataset.busy = '';
    const wide = Math.min(2400, Math.round(c.clientWidth * (devicePixelRatio || 1))) || WIDE, k = wide / page.w;
    await Promise.all([page.background?.fileId, ...page.objects.map((o) => o.fileId)].filter(Boolean).map(need));
    const pics = await picturesFor(page, k), pdf = page.background && await from.render(page, k).catch(() => null);
    if (card.page === page && card.seen) { pageToCanvas(page, wide, 'notes', c, pdf, pics.of); card.drawn = page; }
    if (pdf) pdf.width = pdf.height = 0;
    pics.free();
  }).catch(() => {}).finally(() => { delete card.fig.dataset.busy; }); };
  const watch = new IntersectionObserver((seen) => seen.forEach((e) => { const card = cards.get(e.target.dataset.id); if (!card) return; card.seen = e.isIntersecting; if (card.seen) draw(card); else card.canvas.width = card.canvas.height = 0; }), { rootMargin: '600px' });

  const tap = (card, e) => {
    const r = card.canvas.getBoundingClientRect(), k = card.page.w / r.width, x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k;
    const o = card.page.objects.findLast((it) => ['tape', 'link'].includes(it.type) && hits(it, x, y));
    if (o?.type === 'tape') { card.page = { ...card.page, objects: card.page.objects.map((it) => (it === o ? makeObject({ ...o, open: !o.open }) : it)) }; draw(card); } // peeking is for the one who looks. Nothing is sent
    else if (o?.to.url) openWeb(o.to.url);
    else if (o) cards.get(o.to.page)?.fig.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };

  function fill({ notebook, ops }) {
    const text = JSON.stringify(ops);
    if (text === last) return;
    last = text;
    const state = ops.map((op) => cleanOp(op, notebook)).filter(Boolean).reduce(merge, newState()), book = bookOf(state, notebook);
    $('#viewname').textContent = document.title = book.title;
    $('#viewsay').textContent = `${book.pageIds.length} ${book.pageIds.length === 1 ? 'page' : 'pages'}. Shared with you to look at.`;
    for (const [id, card] of cards) if (!book.pageIds.includes(id)) { watch.unobserve(card.fig); card.fig.remove(); cards.delete(id); }
    book.pageIds.forEach((id, i) => {
      const look = valueOf(state, id, 'sheet') ?? { w: 595, h: 842 }, { strokes, objects } = contentsOf(state.pages.get(id));
      const page = { id, notebookId: notebook, w: look.w, h: look.h, paper: valueOf(state, id, 'paper') ?? 'ruled', tone: valueOf(state, id, 'tone') ?? 'white', ...(look.background ? { background: { ...look.background, fileId: local(look.background.fileId) } } : {}), strokes, objects: objects.map((o) => (o.type === 'image' ? { ...o, fileId: local(o.fileId) } : o)) };
      let card = cards.get(id);
      if (!card) {
        const fig = el('figure'), canvas = el('canvas');
        fig.dataset.id = id;
        canvas.setAttribute('role', 'img');
        fig.append(canvas, waiting('Loading this page'), el('figcaption'));
        card = { fig, canvas, seen: false };
        canvas.onclick = (e) => tap(card, e);
        cards.set(id, card);
      }
      card.page = page;
      card.canvas.style.aspectRatio = `${page.w} / ${page.h}`;
      card.canvas.setAttribute('aria-label', `Page ${i + 1}. ${objects.filter((o) => o.type === 'text').map((o) => o.text).join(' ')}`);
      card.fig.lastChild.textContent = `${i + 1} of ${book.pageIds.length}`;
      if (list.children[i] !== card.fig) list.insertBefore(card.fig, list.children[i] ?? null);
      watch.observe(card.fig);
      if (card.seen) draw(card);
    });
  }

  for (;;) {
    try { fill(await api('GET', `/shared/${token}`)); } catch (e) {
      if (e.status) { // turned off, or over
        done();
        list.replaceChildren();
        cards.clear();
        $('#viewname').textContent = document.title = 'Ink Twice';
        $('#viewsay').textContent = e.status === 404 ? 'This link does not work any more. Ask for a new one.' : e.message;
        return;
      }
      if (!last) $('#viewsay').textContent = 'There is no connection. This page opens when there is.';
    }
    done();
    await new Promise((ok) => setTimeout(ok, AGAIN));
  }
}
