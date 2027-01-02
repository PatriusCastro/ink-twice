// Things on a page that are not ink: text, pictures, shapes and tape. Like
// strokes they never change: an edit makes a new object with a new id.
import { boundsOf, clamp, inPolygon, mover, overlaps, segmentSegment } from './geometry.js';
import { dashOf, makeStroke, newId, transformStroke } from './ink.js';

export const LINK_COLOUR = '#2f63d9';
export const SHAPES = { line: 2, arrow: 2, triangle: 3, rect: 4, ellipse: 4, diamond: 4, pentagon: 5, hexagon: 6, star: 10 }; // corners each one is stored as
const round = (v) => Math.round(v * 100) / 100, fine = (v) => Math.round(v * 1e4) / 1e4; // fine enough that scaling text never moves a line break
const flat = (pts) => pts.flatMap(([x, y]) => [x, y, 0]);

/** The corners of a frame, clockwise from its own top left. frame.angle turns it about its centre. */
export function corners({ x, y, w, h, angle }) {
  const to = mover({ a: angle, ox: x + w / 2, oy: y + h / 2 });
  return [to(x, y), to(x + w, y), to(x + w, y + h), to(x, y + h)];
}

/** A shape's outline as points. An ellipse is stored as the four corners of the box around it. */
export function outlineOf(o, steps = 40) {
  const p = [];
  for (let i = 0; i < o.pts.length; i += 2) p.push([o.pts[i], o.pts[i + 1]]);
  if (o.shape === 'line' || o.shape === 'arrow') return p;
  if (o.shape !== 'ellipse') return [...p, p[0]];
  const [cx, cy, ux, uy, vx, vy] = axes(p);
  return Array.from({ length: steps + 1 }, (_, i) => { const t = (i / steps) * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t); return [cx + ux * c + vx * s, cy + uy * c + vy * s]; });
}
const axes = ([a, b, c, d]) => [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (b[0] - a[0]) / 2, (b[1] - a[1]) / 2, (d[0] - a[0]) / 2, (d[1] - a[1]) / 2];

/** The two strokes of an arrow's head, from its tip back. */
export function arrowHead(o) {
  const [x0, y0, x1, y1] = o.pts, len = Math.hypot(x1 - x0, y1 - y0) || 1, r = Math.min(len * 0.4, 9 + o.size * 3);
  const ux = (x0 - x1) / len * r, uy = (y0 - y1) / len * r, c = Math.cos(0.5), s = Math.sin(0.5);
  return [[x1 + ux * c - uy * s, y1 + ux * s + uy * c], [x1 + ux * c + uy * s, y1 - ux * s + uy * c]];
}

/** A shape's outline in dashes or dots. They are stretched a little, so that a line ends on one and a closed shape shows no seam. */
function broken(o, path) {
  const p = outlineOf(o, 160), closed = o.shape !== 'line' && o.shape !== 'arrow', ends = [0];
  for (let i = 1; i < p.length; i++) ends.push(ends[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  const all = ends.at(-1), { on, period } = dashOf(o.dash, o.size), n = Math.min(5000, Math.max(closed ? 3 : on ? 0 : 1, Math.round((closed ? all : all - on) / period))), k = all / (closed ? n * period : n * period + on);
  let i = 1;
  const at = (s) => { while (i < p.length - 1 && ends[i] < s) i++; const t = clamp((s - ends[i - 1]) / (ends[i] - ends[i - 1] || 1), 0, 1); return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t]; };
  for (let j = 0; j < (closed ? n : n + 1); j++) {
    const s = j * period * k, e = s + on * k, [x, y] = at(s);
    path.moveTo(x, y);
    if (!on) { path.lineTo(x + 0.01, y); continue; } // a canvas draws nothing for a line with no length at all
    while (i < p.length - 1 && ends[i] < e) path.lineTo(...p[i++]); // round the corners it passes
    path.lineTo(...at(e));
  }
}

/** Writes a shape to a canvas path, a Path2D or the PDF path writer. */
export function shapePath(o, path) {
  const p = outlineOf(o);
  if (o.dash) broken(o, path);
  else if (o.shape === 'ellipse') ellipsePath(o, path);
  else {
    path.moveTo(...p[0]);
    const closed = o.shape !== 'line' && o.shape !== 'arrow';
    for (const q of closed ? p.slice(1, -1) : p.slice(1)) path.lineTo(...q);
    if (closed) path.closePath();
  }
  if (o.shape === 'arrow') { const [a, b] = arrowHead(o); path.moveTo(...a); path.lineTo(o.pts[2], o.pts[3]); path.lineTo(...b); } // the head is solid even when the line is not
  return path;
}

function ellipsePath(o, path) {
  const [cx, cy, ux, uy, vx, vy] = axes([[o.pts[0], o.pts[1]], [o.pts[2], o.pts[3]], [o.pts[4], o.pts[5]], [o.pts[6], o.pts[7]]]), K = 0.5523;
  const at = (a, b) => [cx + ux * a + vx * b, cy + uy * a + vy * b];
  path.moveTo(...at(1, 0));
  for (const [a, b, c] of [[[1, K], [K, 1], [0, 1]], [[-K, 1], [-1, K], [-1, 0]], [[-1, -K], [-K, -1], [0, -1]], [[K, -1], [1, -K], [1, 0]]]) path.bezierCurveTo(...at(...a), ...at(...b), ...at(...c));
  path.closePath();
}

/** The middle of a link's arrow badge, just past the lower right corner of what it marks. */
export const badgeOf = ({ x, y, w, h, angle }) => mover({ a: angle, ox: x + w / 2, oy: y + h / 2 })(x + w + 11, y + h - 6);
const BADGE = 7;

const boxOf = (o) => (o.type === 'link' ? boundsOf(flat([...corners(o.frame), ...[-1, 1].map((s) => badgeOf(o.frame).map((v) => v + s * (BADGE + 1)))]), 1) : o.type === 'shape' ? boundsOf(flat([...outlineOf(o), ...(o.shape === 'arrow' ? arrowHead(o) : [])]), o.size / 2) : boundsOf(flat(corners(o.frame)), o.type === 'tape' ? TEETH : 0));

/** Every object is made here, so its box is always right. */
export function makeObject(o) {
  const fresh = { ...o, id: newId('o'), layer: o.layer ? 1 : 0 };
  if (o.frame) { const { x, y, w, h, angle = 0 } = o.frame; fresh.frame = Object.freeze({ x: fine(x), y: fine(y), w: fine(w), h: fine(h), angle: fine(((angle % 360) + 360) % 360) }); }
  if (o.style) fresh.style = Object.freeze({ ...o.style });
  if (o.pts) fresh.pts = Object.freeze(o.pts.map(round));
  fresh.box = boxOf(fresh);
  return Object.freeze(fresh);
}

/** Locked text stays as it is until it is unlocked. */
export function lockText({ locked, ...o }, on) { return makeObject(on ? { ...o, locked: true } : o); }

export function transformObject(o, t) {
  const to = mover(t), k = t.k ?? 1;
  if (o.type === 'shape') {
    const pts = [];
    for (let i = 0; i < o.pts.length; i += 2) pts.push(...to(o.pts[i], o.pts[i + 1]));
    return makeObject({ ...o, pts, size: round(o.size * k) });
  }
  const { x, y, w, h, angle } = o.frame, [cx, cy] = to(x + w / 2, y + h / 2);
  const frame = { x: cx - w * k / 2, y: cy - h * k / 2, w: w * k, h: h * k, angle: angle + (t.a ?? 0) };
  return makeObject({ ...o, frame, ...(o.style && { style: { ...o.style, size: fine(o.style.size * k) } }) });
}

/** Moves a stroke or an object. */
export const transformThing = (s, t) => (s.type ? transformObject(s, t) : transformStroke(s, t));

/** Is (x,y) on it, give or take slack? A shape counts only near its line, so you can reach what is inside. */
export function hits(o, x, y, slack = 0) {
  if (o.type === 'link') { const [bx, by] = badgeOf(o.frame); return Math.hypot(x - bx, y - by) <= BADGE + slack; } // only its arrow, so what it marks can still be reached
  if (o.type === 'shape') return touchesShape(o, x, y, x, y, slack);
  const f = o.frame, [px, py] = mover({ a: -f.angle, ox: f.x + f.w / 2, oy: f.y + f.h / 2 })(x, y);
  return px >= f.x - slack && px <= f.x + f.w + slack && py >= f.y - slack && py <= f.y + f.h + slack;
}

/** Does the eraser, swept from a to b with radius r, touch this shape's line? */
export function touchesShape(o, ax, ay, bx, by, r) {
  if (!overlaps(o.box, [Math.min(ax, bx) - r, Math.min(ay, by) - r, Math.max(ax, bx) + r, Math.max(ay, by) + r])) return false;
  const p = outlineOf(o);
  return p.some((q, i) => i && segmentSegment(...p[i - 1], ...q, ax, ay, bx, by) <= r + o.size / 2);
}

/** Like a stroke, an object is caught when at least half of it falls inside the loop. */
export function caughtObject(o, poly) {
  let p;
  if (o.type === 'shape') {
    const line = outlineOf(o);
    p = line.slice(1).flatMap(([x, y], i) => [0.1, 0.3, 0.5, 0.7, 0.9].map((t) => [line[i][0] + (x - line[i][0]) * t, line[i][1] + (y - line[i][1]) * t]));
  } else {
    const [a, b, , d] = corners(o.frame), steps = [0.1, 0.3, 0.5, 0.7, 0.9];
    p = steps.flatMap((u) => steps.map((v) => [a[0] + (b[0] - a[0]) * u + (d[0] - a[0]) * v, a[1] + (b[1] - a[1]) * u + (d[1] - a[1]) * v]));
  }
  return p.filter(([x, y]) => inPolygon(x, y, poly)).length * 2 >= p.length;
}

/** A frame of a new size whose top left corner stays where it was, however it is turned. */
export function sized(f, w, h) {
  const [[x, y]] = corners(f), [dx, dy] = mover({ a: f.angle })(w / 2, h / 2);
  return { x: x + dx - w / 2, y: y + dy - h / 2, w, h, angle: f.angle };
}

/** Cuts a picture to a part of the whole, in fractions, without moving what is left of it. */
export function cropTo(o, crop) {
  const f = o.frame, [x0, y0, x1, y1] = o.crop, W = f.w / (x1 - x0), H = f.h / (y1 - y0), w = (crop[2] - crop[0]) * W, h = (crop[3] - crop[1]) * H;
  const [cx, cy] = mover({ a: f.angle, ox: f.x + f.w / 2, oy: f.y + f.h / 2 })(f.x + ((crop[0] + crop[2]) / 2 - x0) * W, f.y + ((crop[1] + crop[3]) / 2 - y0) * H);
  return makeObject({ ...o, crop: Object.freeze([...crop]), frame: { x: cx - w / 2, y: cy - h / 2, w, h, angle: f.angle } });
}

/** A shape as ballpoint strokes, so that the precise eraser can rub out part of it. */
export function shapeInk(o) {
  const ink = (pts, dash) => makeStroke({ tool: 'ball', color: o.color, size: round(o.size / 0.84), layer: o.layer, dash }, pts.flatMap(([x, y]) => [round(x), round(y), 0.5]));
  const [a, b] = o.shape === 'arrow' ? arrowHead(o) : [];
  return [ink(outlineOf(o), o.dash), ...(a ? [ink([a, [o.pts[2], o.pts[3]], b])] : [])];
}

/** Draws a link: a line under what it marks, and an arrow to tap. Any 2D context will do, the PDF writer too. */
export function drawLink(ctx, { frame }, color, alpha) {
  const [, , b, a] = corners(frame), [x, y] = badgeOf(frame);
  const stroke = (c, w, ...lines) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); for (const l of lines) l.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.stroke(); };
  ctx.globalAlpha = alpha;
  stroke(color, 1.2, [a, b]);
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.moveTo(x + BADGE, y); ctx.arc(x, y, BADGE, 0, 7); ctx.fill();
  stroke('#ffffff', 1.5, [[x - 2.6, y + 2.6], [x + 2.6, y - 2.6]], [[x - 1.6, y - 2.6], [x + 2.6, y - 2.6], [x + 2.6, y + 1.6]]);
  ctx.globalAlpha = 1;
}

const TEETH = 2.5; // how far the cut ends of a tape stick out past its frame
/** Writes a strip of tape, with ends cut by a serrated blade. It always covers its whole frame. */
export function tapePath(o, path) {
  const { x, y, w, h, angle } = o.frame, to = mover({ a: angle, ox: x + w / 2, oy: y + h / 2 }), n = Math.max(2, Math.round(h / 5));
  path.moveTo(...to(x, y));
  path.lineTo(...to(x + w, y));
  for (let i = 0; i < n; i++) { path.lineTo(...to(x + w + TEETH, y + ((i + 0.5) * h) / n)); path.lineTo(...to(x + w, y + ((i + 1) * h) / n)); }
  for (let i = n; i > 0; i--) { path.lineTo(...to(x, y + (i * h) / n)); path.lineTo(...to(x - TEETH, y + ((i - 0.5) * h) / n)); }
  path.closePath();
  return path;
}

/** A strip from one point to another, as wide as the roll. */
export const tapeFrame = (x0, y0, x1, y1, size) => {
  const w = Math.max(size, Math.hypot(x1 - x0, y1 - y0));
  return { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - size / 2, w, h: size, angle: Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI };
};
