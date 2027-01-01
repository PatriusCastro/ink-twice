// Writes the two sample notebooks with a small hand-drawn alphabet, so the
// samples are real strokes: they erase, lasso and compare like your own.
import { newNotebook, newPage } from '../core/model.js';
import { makeStroke } from '../core/ink.js';

// Each letter: [advance, ...polylines]. Baseline 0, x-height 1, ascender 1.7.
const A = {
  a: [1, [.8, .85, .5, 1, .15, .8, .05, .4, .25, .03, .55, .15, .78, .6, .82, .95, .78, .4, .85, .08, 1, .05]],
  b: [.9, [.1, 1.7, .1, .9, .1, .05, .12, .5, .4, .95, .75, .75, .75, .25, .4, 0, .1, .15]],
  c: [.8, [.75, .85, .45, 1, .1, .7, .08, .3, .35, 0, .75, .15]],
  d: [1, [.75, .8, .45, 1, .1, .75, .08, .3, .35, 0, .65, .2, .8, .8, .82, 1.7, .8, .9, .8, .3, .95, .02]],
  e: [.85, [.1, .5, .45, .55, .75, .7, .6, .98, .3, .95, .08, .55, .15, .15, .45, 0, .8, .2]],
  f: [.65, [.7, 1.6, .45, 1.7, .3, 1.4, .3, .7, .28, 0], [.05, .95, .6, .98]],
  g: [.95, [.75, .85, .45, 1, .1, .75, .1, .3, .4, .1, .7, .4, .78, .95, .78, .2, .7, -.5, .35, -.7, .05, -.5]],
  h: [.9, [.1, 1.7, .1, .8, .1, 0, .12, .5, .4, .95, .7, .8, .72, .3, .75, 0]],
  i: [.4, [.15, .95, .13, .4, .2, .03, .32, .05], [.16, 1.35, .19, 1.32]],
  j: [.45, [.3, .95, .3, 0, .2, -.6, -.05, -.6], [.31, 1.35, .33, 1.32]],
  k: [.8, [.1, 1.7, .1, .8, .1, 0], [.65, .95, .3, .6, .12, .45, .4, .3, .7, 0]],
  l: [.4, [.12, 1.7, .1, .8, .15, .1, .32, .02]],
  m: [1.3, [.08, .95, .1, .5, .08, 0, .12, .6, .35, .97, .55, .75, .55, 0, .58, .6, .8, .97, 1.02, .75, 1.02, .2, 1.12, 0]],
  n: [.95, [.08, .95, .1, .5, .08, 0, .12, .55, .42, .97, .7, .75, .7, .2, .8, 0]],
  o: [.9, [.45, 1, .12, .75, .08, .35, .35, 0, .7, .2, .75, .65, .45, 1, .35, .97]],
  p: [.9, [.1, .95, .1, 0, .08, -.7, .1, .3, .2, .8, .5, 1, .78, .7, .7, .2, .4, 0, .12, .15]],
  q: [.95, [.75, .85, .45, 1, .1, .7, .1, .3, .4, .05, .7, .4, .78, .95, .76, 0, .75, -.7, .95, -.5]],
  r: [.68, [.1, .95, .12, .5, .1, 0, .15, .6, .4, .95, .62, .9]],
  s: [.75, [.6, .85, .35, 1, .12, .8, .35, .52, .62, .3, .45, .02, .1, .1]],
  t: [.68, [.3, 1.5, .28, .6, .35, .08, .6, .08], [.05, 1, .6, 1.02]],
  u: [1, [.1, .95, .08, .4, .3, 0, .6, .2, .75, .95, .73, .3, .9, 0]],
  v: [.8, [.05, .95, .35, .02, .36, .02, .7, .98]],
  w: [1.1, [.05, .95, .25, .02, .27, .02, .5, .75, .52, .75, .75, .02, .77, .02, 1, .98]],
  x: [.78, [.08, .95, .65, 0], [.65, .95, .08, 0]],
  y: [.88, [.1, .95, .15, .4, .4, .2, .7, .5], [.75, .95, .6, .1, .35, -.6, .05, -.6]],
  z: [.8, [.1, .92, .65, .95, .65, .95, .1, .03, .1, .03, .7, .03]],
  '.': [.35, [.12, .04, .16, .02]], ',': [.35, [.16, .06, .08, -.25]], ':': [.4, [.15, .75, .18, .73], [.15, .1, .18, .08]],
  '+': [.9, [.1, .5, .7, .5], [.4, .82, .4, .18]], '=': [.9, [.1, .65, .7, .66], [.1, .3, .7, .31]],
  1: [.5, [.1, 1.25, .28, 1.5, .28, .7, .28, 0]], 2: [.9, [.1, 1.2, .4, 1.5, .68, 1.15, .4, .5, .08, .03, .08, .03, .72, .04]],
  3: [.85, [.12, 1.35, .45, 1.5, .65, 1.1, .3, .8, .7, .55, .45, 0, .08, .12]],
};

const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

class Hand {
  constructor(seed, layer = 0) { this.r = rng(seed); this.layer = layer; this.out = []; }
  j(a) { return (this.r() - 0.5) * 2 * a; }

  line(points, { color = '#1d2b6b', size = 2.1, tool = 'fountain' } = {}) {
    const pts = [], n = points.length / 2;
    for (let i = 0; i < n; i++) {
      const edge = Math.min(i, n - 1 - i) / Math.max(1, n / 3);
      pts.push(points[i * 2], points[i * 2 + 1], tool === 'fountain' ? Math.min(0.62, 0.3 + edge * 0.28 + this.j(0.05)) : 0.5);
    }
    this.out.push(makeStroke({ tool, color, size, layer: this.layer }, pts.map((v) => Math.round(v * 100) / 100), Date.now(), 0));
    return this;
  }

  write(text, x, y, h, style) {
    for (const ch of text) {
      if (ch === ' ') { x += h * 0.62; continue; }
      const [adv, ...lines] = A[ch];
      const dy = this.j(h * 0.05), k = h * (1 + this.j(0.05));
      for (const l of lines) this.line(l.map((v, i) => (i % 2 ? y + dy - v * k + this.j(h * 0.015) : x + v * k + (l[i + 1] ?? 0) * h * 0.14 + this.j(h * 0.015))), style);
      x += (adv + 0.12) * h;
    }
    return x;
  }

  arc(cx, cy, rx, ry, a0, a1, style, head = false) {
    const p = [];
    const n = Math.max(6, Math.ceil(Math.abs(a1 - a0) * 9));
    for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; p.push(cx + Math.cos(a) * rx + this.j(0.7), cy + Math.sin(a) * ry + this.j(0.7)); }
    this.line(p, style);
    if (head) {
      const [ex, ey] = p.slice(-2), t = a1 + (a1 > a0 ? 1 : -1) * Math.PI / 2;
      const at = (d) => [ex - Math.cos(t + d) * 12, ey - Math.sin(t + d) * 12];
      this.line([...at(0.5), ex, ey, ex, ey, ...at(-0.5)], style);
    }
    return this;
  }
}

const BLUE = '#1d2b6b', ROSE = '#d4145a', GREEN = '#0f7a5a', YELLOW = '#ffd400', SKY = '#2f86d6';

function startHere() {
  const { book, pages } = newNotebook({ title: 'Start here (sample)', binding: 'paper', picture: 'squiggle', paper: 'ruled' });
  const one = new Hand(11), two = new Hand(29);
  one.line([82, 73, 180, 70, 300, 74, 392, 70], { tool: 'marker', color: YELLOW, size: 24 });
  one.write('write it twice', 84, 82, 24, { size: 3.1 });
  let y = 136;
  for (const [t, c] of [['the first pass gets it on paper.', BLUE], ['the second pass gets it in your head.', ROSE]]) { one.write(t, 84, y, 12.5, { color: c }); y += 50; }
  one.write('1. take notes here like always', 84, 261, 11.5);
  one.write('2. tap from memory. they hide', 84, 311, 11.5);
  one.write('3. write it all again, then compare', 84, 361, 11.5);
  one.write('pale ink = what you forgot', 130, 436, 12.5, { color: ROSE });
  one.arc(266, 430, 186, 32, -2.2, 4.4, { color: ROSE, tool: 'ball', size: 1.8 });
  one.write('try me: scribble below', 84, 536, 11.5, { color: GREEN });
  one.arc(250, 560, 190, 26, 2.7, 1.2, { color: GREEN, tool: 'ball', size: 1.8 }, true);
  pages[0].strokes = one.out;
  const page = newPage(book, { paper: 'dots' });
  two.write('moving around', 54, 84, 20, { size: 2.8 });
  two.line([54, 98, 160, 95, 270, 99], { tool: 'ball', color: ROSE, size: 2.4 });
  y = 150;
  for (const [a, b] of [['two fingers', 'zoom and slide'], ['two finger tap', 'undo'], ['three finger tap', 'redo'], ['lasso', 'circle, then drag'], ['tap a tool twice', 'size and ink']]) {
    two.write(a, 54, y, 11.5, { color: SKY });
    two.write(b, 290, y, 11.5);
    y += 46;
  }
  page.strokes = two.out;
  book.pageIds.push(page.id);
  return { book, pages: [pages[0], page] };
}

function waterCycle() {
  const { book, pages } = newNotebook({ title: 'Water cycle (sample)', binding: 'carbon', picture: 'drop', paper: 'grid' });
  const draw = (h, skip = []) => {
    const has = (k) => !skip.includes(k);
    h.write('the water cycle', 150, 82, 19, { size: 2.8 });
    if (has('hl')) h.line([146, 76, 260, 73, 420, 77], { tool: 'marker', color: YELLOW, size: 20 });
    h.arc(298, 300, 150, 130, 2.5, 3.9, { color: SKY, size: 3 }, true);
    h.arc(298, 300, 150, 130, 4.2, 5.3, { color: SKY, size: 3 }, true);
    h.arc(298, 300, 150, 130, 5.7, 7.1, { color: SKY, size: 3 }, true);
    if (has('runoff')) h.arc(298, 300, 150, 130, 7.4, 8.4, { color: SKY, size: 3 }, true);
    h.write('evaporation', 34, 250, 11.5);
    h.write('condensation', 236, 150, 11.5);
    h.write('rain', 462, 290, 11.5);
    if (has('runoff')) h.write('runoff', 262, 462, 11.5, { color: GREEN });
    h.write('1. sun heats the sea', 72, 540, 12);
    h.write('2. vapour cools into cloud', 72, 594, 12);
    if (has('three')) h.write('3. drops join, get heavy, fall', 72, 648, 12);
    return h.out;
  };
  pages[0].strokes = [...draw(new Hand(7)), ...draw(new Hand(101, 1), ['hl', 'runoff', 'three'])];
  return { book, pages };
}

/** The same ids on every device, so that signing in on a second one does not double the samples. */
function fixed({ book, pages }, name) {
  const ids = pages.map((_, i) => `p-sample-${name}-${i + 1}`), id = `n-sample-${name}`;
  return { book: { ...book, id, pageIds: ids }, pages: pages.map((p, i) => ({ ...p, id: ids[i], notebookId: id, strokes: p.strokes.map((s, k) => Object.freeze({ ...s, id: `s-sample-${name}-${i + 1}-${k}` })) })) };
}

export const samples = () => [fixed(waterCycle(), 'water'), fixed(startHere(), 'start')];
