// The ink engine: raw pointer samples in, filled outlines out.
// Nothing here touches the DOM. Paths are written to any object with the
// Path2D methods (moveTo, lineTo, arc), so tests and a future PDF
// writer can pass their own recorder.
import { boundsOf, clamp, mover } from './geometry.js';

/** How each ink tool turns pressure into a radius. size is the nominal width in points. */
export const INKS = {
  fountain: { radius: (size, p) => size * (0.2 + 0.62 * Math.pow(p, 0.85)), alpha: 1, pressure: true },
  ball: { radius: (size) => size * 0.42, alpha: 1, pressure: false },
  marker: { radius: (size) => size * 0.5, alpha: 0.34, pressure: false },
};

export const isInk = (tool) => tool in INKS;

export const DASHES = ['dash', 'dot']; // a line with neither is solid
/** How a broken line of width w repeats, in points: on is inked out of every period. Round ends add w to each dash, so a dot is a dash of no length. */
export const dashOf = (dash, w) => (dash === 'dot' ? { on: 0, period: w * 1.9 + 1 } : { on: w * 2.2 + 1.5, period: w * 4.6 + 3 });
const ribbonFor = ({ tool, size, dash }, path) => new Ribbon(path, dash && dashOf(dash, INKS[tool].radius(size, 0.5) * 2));

/** How a fountain pen behaves, each from 0 to 1. It shapes the pressure that is stored, so a stroke draws the same whatever the pen is set to later. */
export const FEEL = {
  press: 0.5, // how much pressing changes the line. 0 is an even line
  point: 0, // how long the ends taper
  steady: 0.5, // how much a shaky hand is smoothed
};

let counter = 0;
export function newId(prefix = 's') {
  counter = (counter + 1) % 46656;
  return prefix + Date.now().toString(36) + counter.toString(36).padStart(3, '0') + Math.floor(Math.random() * 36 ** 6).toString(36).padStart(6, '0'); // two devices must never make the same one
}

/**
 * Emits one closed shape made of convex pieces: a disc per sample and a quad
 * between neighbours. Every piece winds the same way, so a nonzero fill can
 * never leave holes, however tightly the line turns.
 */
export class Ribbon {
  constructor(path, dash = null) {
    this.path = path;
    this.dash = dash; // see dashOf
    this.way = 0; // how far along the line it is, which decides where the dashes fall
    this.last = null; // last control point {x,y,r}
    this.mid = null; // where the curve has been drawn up to
  }

  add(x, y, r) {
    const pt = { x, y, r };
    if (!this.last) {
      this.disc(pt);
      this.last = this.mid = pt;
      return;
    }
    const m = { x: (this.last.x + x) / 2, y: (this.last.y + y) / 2, r: (this.last.r + r) / 2 };
    this.curve(this.mid, this.last, m);
    this.mid = m;
    this.last = pt;
  }

  /** Draws the straight bit from the last midpoint to the last point. */
  end(path = this.path) {
    if (this.last && this.mid !== this.last) this.link(this.mid, this.last, path);
  }

  curve(a, c, b) {
    const len = Math.hypot(c.x - a.x, c.y - a.y) + Math.hypot(b.x - c.x, b.y - c.y);
    const n = clamp(Math.ceil(len / Math.max(0.7, Math.min(a.r, b.r) * 0.8)), 1, 64);
    let prev = a;
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t;
      const next = {
        x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
        y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
        r: u * u * a.r + 2 * u * t * c.r + t * t * b.r,
      };
      this.link(prev, next);
      prev = next;
    }
  }

  link(a, b, path = this.path) {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!this.dash || !(len < this.dash.period * 1000)) return this.piece(a, b, path); // the limit is for broken files, which could ask for endless dashes
    const { on, period } = this.dash, from = this.way, to = (this.way += len);
    const at = (s) => { const t = len ? (s - from) / len : 0; return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, r: a.r + (b.r - a.r) * t }; };
    for (let k = Math.floor(from / period); k * period <= to; k++) {
      const s = Math.max(from, k * period), e = Math.min(to, k * period + on);
      if (s > e) continue;
      if (s === k * period) this.disc(at(s), path);
      if (e > s) this.piece(at(s), at(e), path);
    }
  }

  piece(a, b, path) {
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    if (len > 1e-6) {
      const nx = -dy / len, ny = dx / len;
      path.moveTo(a.x - nx * a.r, a.y - ny * a.r);
      path.lineTo(b.x - nx * b.r, b.y - ny * b.r);
      path.lineTo(b.x + nx * b.r, b.y + ny * b.r);
      path.lineTo(a.x + nx * a.r, a.y + ny * a.r); // no closePath(): a fill closes every piece, and Chrome measures the whole path at each call
    }
    this.disc(b, path);
  }

  disc(p, path = this.path) {
    path.moveTo(p.x + p.r, p.y);
    path.arc(p.x, p.y, p.r, 0, Math.PI * 2);
  }
}

/** Writes a finished stroke's outline to path and returns it. */
export function outline(stroke, path) {
  const ink = INKS[stroke.tool], ribbon = ribbonFor(stroke, path), { pts, size } = stroke;
  for (let i = 0; i < pts.length; i += 3) ribbon.add(pts[i], pts[i + 1], ink.radius(size, pts[i + 2]));
  ribbon.end();
  return path;
}

const round = (v) => Math.round(v * 100) / 100;

/** Turns live pointer samples into a stroke: smooths position, filters or simulates pressure. */
export class StrokeBuilder {
  /** @param {{tool:string,color:string,size:number,layer:number,dash?:string}} style */
  constructor(style, hasPressure, path = null) {
    this.style = style;
    this.hasPressure = hasPressure;
    this.ribbon = path ? ribbonFor(style, path) : null;
    const { press, point, steady } = style.tool === 'fountain' ? { ...FEEL, ...style.feel } : FEEL;
    this.press = press * 2;
    this.taper = style.size * 8 * point; // in points, at each end
    this.pull = steady < 0.5 ? 0.85 - steady * 0.46 : 0.62 - (steady - 0.5) * 0.74; // how far the ink moves towards the nib at each sample
    this.pts = [];
    this.full = []; // pressure before the ends are tapered
    this.way = 0;
    this.t0 = Date.now();
    this.raw = null;
  }

  add(x, y, pressure, time) {
    const ink = INKS[this.style.tool];
    if (!this.raw) {
      const p = this.hasPressure && pressure > 0 ? pressure : 0.35;
      this.raw = { x, y, t: time };
      this.cur = { x, y, p };
      this.emit();
      return true;
    }
    const step = Math.hypot(x - this.raw.x, y - this.raw.y);
    if (step < 0.12) return false; // sensor noise, not movement
    let target = 0.5;
    if (ink.pressure) {
      if (this.hasPressure) target = pressure || this.cur.p;
      else target = clamp(0.72 - (step / Math.max(1, time - this.raw.t)) * 0.28, 0.16, 0.72); // faster is thinner
    }
    this.raw = { x, y, t: time };
    const c = this.cur;
    this.cur = { x: c.x + (x - c.x) * this.pull, y: c.y + (y - c.y) * this.pull, p: c.p + (target - c.p) * 0.3 };
    this.emit();
    return true;
  }

  emit() {
    const { x, y } = this.cur, { pts } = this, n = pts.length;
    if (n) this.way += Math.hypot(x - pts[n - 3], y - pts[n - 2]);
    const p = this.weight();
    this.full.push(p);
    pts.push(round(x), round(y), round(p * this.start()));
    this.ribbon?.add(x, y, INKS[this.style.tool].radius(this.style.size, p * this.start()));
  }

  weight() { return clamp(0.5 + (this.cur.p - 0.5) * this.press, 0, 1); }
  start() { return this.taper ? Math.min(1, this.way / this.taper) : 1; }

  /** Writes the not-yet-settled tip, plus any predicted points, to a throwaway path. */
  tip(path, predicted = []) {
    const live = this.ribbon, tail = new Ribbon(path, live.dash);
    tail.last = live.last;
    tail.mid = live.mid;
    tail.way = live.way;
    const r = INKS[this.style.tool].radius(this.style.size, this.weight() * this.start());
    if (this.raw) tail.add(this.raw.x, this.raw.y, r);
    for (const q of predicted) tail.add(q.x, q.y, r);
    tail.end();
    return path;
  }

  finish() {
    // Smoothing trails the nib, so close the gap to where it really lifted.
    if (Math.hypot(this.raw.x - this.cur.x, this.raw.y - this.cur.y) > 0.05) {
      this.cur = { x: this.raw.x, y: this.raw.y, p: this.cur.p };
      this.emit();
    }
    if (this.taper) this.sharpen();
    return makeStroke(this.style, this.pts, this.t0, Date.now() - this.t0);
  }

  /** Tapers both ends, now that it is known where the far one is. A dot stays round, and a short stroke keeps a body. */
  sharpen() {
    const { pts, full, way } = this, end = way < this.style.size * 1.5 ? 0 : Math.min(this.taper, way / 3);
    for (let i = 0, at = 0; i < full.length; i++) {
      if (i) at += Math.hypot(pts[i * 3] - pts[i * 3 - 3], pts[i * 3 + 1] - pts[i * 3 - 2]);
      pts[i * 3 + 2] = round(full[i] * (end ? clamp(Math.min(at, way - at) / end, 0, 1) : 1));
    }
  }
}

/** Strokes are immutable. To change one, make a new one with a new id. */
export function makeStroke(style, pts, t = Date.now(), d = 0) {
  const { tool, color, size, layer = 0, dash } = style;
  return Object.freeze({ id: newId(), tool, color, size, layer, ...(dash && { dash }), t, d, pts, box: boundsOf(pts, INKS[tool].radius(size, 1)) });
}

/** Scales and turns about (ox,oy), then shifts. Width scales too. See mover in geometry.js. */
export function transformStroke(s, t) {
  const pts = new Array(s.pts.length), to = mover(t);
  for (let i = 0; i < pts.length; i += 3) {
    const [x, y] = to(s.pts[i], s.pts[i + 1]);
    pts[i] = round(x);
    pts[i + 1] = round(y);
    pts[i + 2] = s.pts[i + 2];
  }
  return makeStroke({ ...s, size: round(s.size * (t.k ?? 1)) }, pts, s.t, s.d);
}
