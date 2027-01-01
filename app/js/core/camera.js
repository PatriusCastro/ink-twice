// Where the pages sit and which part of them the screen shows.
// world = page points, pages stacked downwards and centred on x = 0.
// screen = (world - camera) * zoom, in CSS pixels.
import { clamp } from './geometry.js';

export const GAP = 40, GAPS = [0, 160]; // the usual space between pages, and the least and most of your own
export const MIN_ZOOM = 0.3, MAX_ZOOM = 8;

/**
 * Learns how much ink this device can redraw on every frame while paper moves. Timing the drawing calls is not
 * enough: most of the work happens later, on the graphics side, and shows only as late frames.
 */
export class Pace {
  constructor() { this.most = Infinity; this.late = 0; this.last = 0; }
  /** A frame that redrew this many strokes begins at now, in ms. Three late ones in a row are a sign, one is an accident. */
  frame(now, strokes) {
    const gap = now - this.last;
    this.last = now;
    this.late = gap > 24 && gap < 1000 ? this.late + 1 : 0; // longer than that, the finger was resting
    if (this.late >= 3 && strokes >= 50) this.most = Math.min(this.most, strokes);
  }
  tooMuch(strokes) { return strokes >= this.most; }
}

export class Camera {
  constructor() {
    this.x = 0; this.y = 0; this.z = 1;
    this.vw = 1; this.vh = 1;
    this.inset = { left: 0, right: 0, top: 0, bottom: 0 };
    this.frames = [];
    this.width = 1; this.height = 1;
    this.gap = GAP;
    this.foot = 0; // room kept under the last page, in CSS pixels
  }

  layout(pages) {
    let y = 0;
    this.width = Math.max(1, ...pages.map((p) => p.w));
    this.frames = pages.map((p) => {
      const f = { x: -p.w / 2, y, w: p.w, h: p.h };
      y += p.h + this.gap;
      return f;
    });
    this.height = Math.max(1, y - this.gap);
  }

  /** Changes the space between pages. The page in the middle of the screen stays where it is. */
  space(gap, pages) {
    const i = this.current(), y = this.frames[i].y;
    this.gap = gap;
    this.layout(pages);
    this.y += this.frames[i].y - y;
    this.settle();
  }

  resize(vw, vh) { this.vw = vw; this.vh = vh; }

  fitZoom() {
    const room = this.vw - this.inset.left - this.inset.right - 28;
    return clamp(room / this.width, 0.05, 2);
  }

  /** A poster-sized PDF page must still fit the screen. */
  get minZoom() { return Math.min(MIN_ZOOM, this.fitZoom()); }

  toWorld(sx, sy) { return { x: sx / this.z + this.x, y: sy / this.z + this.y }; }
  toScreen(wx, wy) { return { x: (wx - this.x) * this.z, y: (wy - this.y) * this.z }; }

  /** Zoom while keeping the world point under (sx,sy) still. */
  zoomAt(sx, sy, z) {
    const at = this.toWorld(sx, sy);
    this.z = clamp(z, this.minZoom, MAX_ZOOM);
    this.x = at.x - sx / this.z;
    this.y = at.y - sy / this.z;
  }

  pan(dx, dy) { this.x -= dx / this.z; this.y -= dy / this.z; }

  /** Keep paper on screen. Returns true if it had to pull the view back. */
  settle() {
    const { x, y, z, inset } = this, m = 18 / z;
    const left = inset.left / z, right = inset.right / z, top = inset.top / z, bottom = inset.bottom / z;
    const w = this.vw / z, h = this.vh / z, half = this.width / 2;
    const roomW = w - left - right, roomH = h - top - bottom;
    if (this.width + 2 * m <= roomW) this.x = -left - roomW / 2;
    else this.x = clamp(this.x, -half - m - left, half + m - w + right);
    const foot = this.foot / z;
    if (this.height + foot + 2 * m <= roomH) this.y = -top - m;
    else this.y = clamp(this.y, -m - top, this.height + foot + m - h + bottom);
    return this.x !== x || this.y !== y;
  }

  showPage(i, z = this.z) {
    const f = this.frames[i];
    if (!f) return;
    this.z = z;
    this.x = -(this.inset.left + (this.vw - this.inset.left - this.inset.right) / 2) / z;
    this.y = f.y - (this.inset.top + 18) / z;
    this.settle();
  }

  pageAt(wx, wy) { return this.frames.findIndex((f) => wx >= f.x && wx <= f.x + f.w && wy >= f.y && wy <= f.y + f.h); }

  /** The page nearest the middle of the screen. */
  current() {
    const mid = this.y + this.vh / 2 / this.z;
    let best = 0, gap = Infinity;
    this.frames.forEach((f, i) => {
      const d = mid < f.y ? f.y - mid : mid > f.y + f.h ? mid - f.y - f.h : 0;
      if (d < gap) { gap = d; best = i; }
    });
    return best;
  }

  visible() {
    const y0 = this.y, y1 = this.y + this.vh / this.z;
    return this.frames.map((f, i) => i).filter((i) => this.frames[i].y <= y1 && this.frames[i].y + this.frames[i].h >= y0);
  }
}
