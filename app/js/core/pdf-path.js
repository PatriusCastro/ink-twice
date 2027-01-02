// A stand-in for a 2D context that writes PDF operators. It covers exactly what
// render.js and ink.js call, so paper and ink reach a PDF through the same code
// that draws them on screen. Nothing here knows about PDF files, only operators.
import { mover } from './geometry.js';
import { outline } from './ink.js';
import { corners, drawLink, shapePath, tapePath } from './objects.js';
import { LINE, fontFor } from './text.js';

const n = (v) => String(Math.round(v * 100) / 100);
const rgb = (hex) => [1, 3, 5].map((i) => n(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');
const K = 0.5523; // how far a cubic's handles reach to make a quarter circle

export class PdfPath {
  constructor() {
    this.out = [];
    this.path = [];
    this.alphas = new Set();
    this.fillStyle = this.strokeStyle = '#000000';
    this.lineWidth = 1;
    this.globalAlpha = 1;
  }

  beginPath() { this.path = []; }
  moveTo(x, y) { this.path.push(`${n(x)} ${n(y)} m`); }
  lineTo(x, y) { this.path.push(`${n(x)} ${n(y)} l`); }
  bezierCurveTo(...v) { this.path.push(v.map(n).join(' ') + ' c'); }
  closePath() { this.path.push('h'); }

  /** Always a full circle that starts at the right, which is the only arc the app draws. */
  arc(x, y, r) {
    const k = r * K, c = (...v) => this.path.push(v.map(n).join(' ') + ' c');
    c(x + r, y + k, x + k, y + r, x, y + r);
    c(x - k, y + r, x - r, y + k, x - r, y);
    c(x - r, y - k, x - k, y - r, x, y - r);
    c(x + k, y - r, x + r, y - k, x + r, y);
  }

  // PDF forbids changing colour or opacity inside a path, so both are written just before it.
  fill() { this.paint(`${rgb(this.fillStyle)} rg`, 'f'); }
  stroke() { this.paint(`${rgb(this.strokeStyle)} RG ${n(this.lineWidth)} w`, 'S'); }
  fillRect(x, y, w, h) {
    const was = this.path;
    this.path = [`${n(x)} ${n(y)} ${n(w)} ${n(h)} re`];
    this.fill();
    this.path = was;
  }

  paint(style, op) {
    if (!this.path.length) return;
    this.alphas.add(this.globalAlpha);
    this.out.push(`/${alphaName(this.globalAlpha)} gs ${style}`, this.path.join('\n'), op);
  }

  /** Operators of their own, such as text or a picture, at the current opacity. */
  put(ops) {
    this.alphas.add(this.globalAlpha);
    this.out.push(`q /${alphaName(this.globalAlpha)} gs ${ops} Q`);
  }

  toString() { return this.out.join('\n'); }
}

/**
 * Writes a stroke as round-ended lines through the same discs its outline is made of.
 * That fills the same shape in about a tenth of the bytes. A line has one width, so a
 * pressure pen becomes a run of lines. Those overlap, which would show through if the
 * ink is see-through, so then it is written as one filled outline after all. So is a broken line.
 */
export function inkTo(pen, stroke, color, alpha) {
  const dots = [], skip = () => {};
  outline(stroke, { moveTo: skip, lineTo: skip, arc: (x, y, r) => dots.push([x, y, r]) });
  const even = dots.every((d) => Math.abs(d[2] - dots[0][2]) < 1e-6);
  pen.globalAlpha = alpha;
  pen.fillStyle = pen.strokeStyle = color;
  pen.beginPath();
  if (stroke.dash || (!even && alpha < 1)) { outline(stroke, pen); return pen.fill(); }
  const width = (i) => (even ? dots[0][2] * 2 : Math.round((dots[i - 1][2] + dots[i][2]) * 20) / 20); // steps too fine to see at 800%
  if (dots.length === 1) dots.push(dots[0]); // a dot is a line that goes nowhere, with round ends
  pen.moveTo(dots[0][0], dots[0][1]);
  pen.lineWidth = width(1);
  for (let i = 1; i < dots.length; i++) {
    if (width(i) !== pen.lineWidth) {
      pen.stroke();
      pen.beginPath();
      pen.moveTo(dots[i - 1][0], dots[i - 1][1]);
      pen.lineWidth = width(i);
    }
    pen.lineTo(dots[i][0], dots[i][1]);
  }
  pen.stroke();
}

/** Writes a shape, a link or a strip of tape, as drawObject in render.js does on screen. */
export function objectTo(pen, o, color, alpha) {
  if (o.type === 'link') return drawLink(pen, o, color, alpha);
  pen.globalAlpha = alpha;
  pen.fillStyle = pen.strokeStyle = color;
  pen.lineWidth = o.size ?? 1;
  pen.beginPath();
  (o.type === 'tape' ? tapePath : shapePath)(o, pen);
  if (o.type === 'tape') pen.fill();
  if (o.type === 'tape') pen.globalAlpha = 1;
  if (o.type === 'shape' || alpha < 1) pen.stroke();
}

const five = (v) => String(+v.toFixed(5));
/** Draws a picture already named in the page's resources. crop cuts it with a clip. */
export function pictureTo(pen, { frame, crop: [x0, y0, x1, y1] }, name, alpha) {
  const q = corners(frame), [a, b, , d] = q, W = x1 - x0, H = y1 - y0;
  const u = [(b[0] - a[0]) / W, (b[1] - a[1]) / W], v = [(d[0] - a[0]) / H, (d[1] - a[1]) / H]; // the sides of the whole picture
  const x = a[0] - u[0] * x0 + v[0] * (1 - y0), y = a[1] - u[1] * x0 + v[1] * (1 - y0); // its bottom left, where PDF starts
  pen.globalAlpha = alpha;
  pen.put(`${q.map(([px, py], i) => `${n(px)} ${n(py)} ${i ? 'l' : 'm'}`).join(' ')} h W n ${[u[0], u[1], -v[0], -v[1], x, y].map(five).join(' ')} cm /${name} Do`);
}

/** Writes lines of typed text. lines is [{ hex, x }], x from the left of the box. */
export function textTo(pen, { frame: f, style }, lines, font, color, alpha) {
  const { size } = style;
  const to = mover({ a: f.angle, ox: f.x + f.w / 2, oy: f.y + f.h / 2 }), c = Math.cos(f.angle * Math.PI / 180), s = Math.sin(f.angle * Math.PI / 180);
  const body = lines.map(({ hex, x }, i) => `${[c, s, s, -c, ...to(f.x + x, f.y + (i * LINE + fontFor(style).base) * size)].map(five).join(' ')} Tm ${hex} Tj`).join('\n');
  pen.globalAlpha = alpha;
  pen.put(`BT ${rgb(color)} rg /${font} ${five(size)} Tf ${body} ET`);
}

/** The name an opacity goes by in the page's resources. */
export const alphaName = (a) => 'InkTwice' + Math.round(a * 100);

/**
 * The matrix that takes our page points (origin top left, y down, as the page is
 * seen) to a PDF page's own space. box is the visible part of the page before
 * rotation, rotate is how far readers turn it clockwise.
 */
export function pageMatrix([x0, y0, x1, y1], rotate, w, h) {
  const sideways = rotate === 90 || rotate === 270;
  const kx = (sideways ? y1 - y0 : x1 - x0) / w, ky = (sideways ? x1 - x0 : y1 - y0) / h;
  if (rotate === 90) return [0, kx, ky, 0, x0, y0];
  if (rotate === 180) return [-kx, 0, 0, ky, x1, y0];
  if (rotate === 270) return [0, -kx, -ky, 0, x1, y1];
  return [kx, 0, 0, -ky, x0, y1];
}

/** The part of a page that readers show: the crop box, kept inside the media box. */
export function visibleBox(media, crop) {
  const box = [Math.max(media[0], crop[0]), Math.max(media[1], crop[1]), Math.min(media[2], crop[2]), Math.min(media[3], crop[3])];
  return box[0] < box[2] && box[1] < box[3] ? box : media;
}
