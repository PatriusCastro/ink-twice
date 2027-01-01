// The ink engine: raw pointer samples in, filled outlines out.
// Nothing here touches the DOM. Paths are written to any object with the
// Path2D methods (moveTo, lineTo, closePath, arc), so tests and a future PDF
// writer can pass their own recorder.
import { boundsOf, clamp, mover } from './geometry.js';

/** How each ink tool turns pressure into a radius. size is the nominal width in points. */
export const INKS = {
  fountain: { radius: (size, p) => size * (0.2 + 0.62 * Math.pow(p, 0.85)), alpha: 1, pressure: true },
  ball: { radius: (size) => size * 0.42, alpha: 1, pressure: false },
  marker: { radius: (size) => size * 0.5, alpha: 0.34, pressure: false },
};

export const isInk = (tool) => tool in INKS;

let counter = 0;
export function newId(prefix = 's') {
  counter = (counter + 1) % 46656;
  return prefix + Date.now().toString(36) + counter.toString(36).padStart(3, '0') + Math.floor(Math.random() * 1296).toString(36).padStart(2, '0');
}

/**
 * Emits one closed shape made of convex pieces: a disc per sample and a quad
 * between neighbours. Every piece winds the same way, so a nonzero fill can
 * never leave holes, however tightly the line turns.
 */
export class Ribbon {
  constructor(path) {
    this.path = path;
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
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    if (len > 1e-6) {
      const nx = -dy / len, ny = dx / len;
      path.moveTo(a.x - nx * a.r, a.y - ny * a.r);
      path.lineTo(b.x - nx * b.r, b.y - ny * b.r);
      path.lineTo(b.x + nx * b.r, b.y + ny * b.r);
      path.lineTo(a.x + nx * a.r, a.y + ny * a.r);
      path.closePath();
    }
    this.disc(b, path);
  }

  disc(p, path = this.path) {
    path.moveTo(p.x + p.r, p.y);
    path.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    path.closePath();
  }
}

/** Writes a finished stroke's outline to path and returns it. */
export function outline(stroke, path) {
  const ink = INKS[stroke.tool], ribbon = new Ribbon(path), { pts, size } = stroke;
  for (let i = 0; i < pts.length; i += 3) ribbon.add(pts[i], pts[i + 1], ink.radius(size, pts[i + 2]));
  ribbon.end();
  return path;
}

const round = (v) => Math.round(v * 100) / 100;

/** Turns live pointer samples into a stroke: smooths position, filters or simulates pressure. */
export class StrokeBuilder {
  /** @param {{tool:string,color:string,size:number,layer:number}} style */
  constructor(style, hasPressure, path = null) {
    this.style = style;
    this.hasPressure = hasPressure;
    this.ribbon = path ? new Ribbon(path) : null;
    this.pts = [];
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
    this.cur = { x: c.x + (x - c.x) * 0.62, y: c.y + (y - c.y) * 0.62, p: c.p + (target - c.p) * 0.3 };
    this.emit();
    return true;
  }

  emit() {
    const { x, y, p } = this.cur;
    this.pts.push(round(x), round(y), round(p));
    this.ribbon?.add(x, y, INKS[this.style.tool].radius(this.style.size, p));
  }

  /** Writes the not-yet-settled tip, plus any predicted points, to a throwaway path. */
  tip(path, predicted = []) {
    const live = this.ribbon, tail = new Ribbon(path);
    tail.last = live.last;
    tail.mid = live.mid;
    const r = INKS[this.style.tool].radius(this.style.size, this.cur.p);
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
    return makeStroke(this.style, this.pts, this.t0, Date.now() - this.t0);
  }
}

/** Strokes are immutable. To change one, make a new one with a new id. */
export function makeStroke(style, pts, t = Date.now(), d = 0) {
  const { tool, color, size, layer = 0 } = style;
  return Object.freeze({ id: newId(), tool, color, size, layer, t, d, pts, box: boundsOf(pts, INKS[tool].radius(size, 1)) });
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
