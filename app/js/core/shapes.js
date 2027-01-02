// Turns a rough stroke into a clean shape, or says it is not sure. A wrong guess
// ruins handwriting, so every test here leans towards null. See docs/INK-ENGINE.md.
import { boundsOf, pointSegment } from './geometry.js';

const SMALLEST = 42; // points across. Most handwriting is smaller, and an O must stay an O
const SURE = 0.5; // least confidence that snaps
const N = 96;
const STEP = 4; // points between samples when looking for a line
const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** N points evenly spaced along the stroke, so pauses and speed no longer count. */
function even(pts, least = 1) {
  const p = [];
  for (let i = 0; i < pts.length; i += 3) { const q = [pts[i], pts[i + 1]]; if (!p.length || gap(p.at(-1), q) >= least || i + 3 >= pts.length) p.push(q); } // a resting or shaking hand adds no length
  let length = 0;
  for (let i = 1; i < p.length; i++) length += gap(p[i - 1], p[i]);
  const out = [p[0]], step = length / (N - 1);
  let at = p[0], need = step;
  for (let i = 1; i < p.length;) {
    const d = gap(at, p[i]);
    if (d < need) { need -= d; at = p[i++]; continue; }
    at = [at[0] + ((p[i][0] - at[0]) * need) / d, at[1] + ((p[i][1] - at[1]) * need) / d];
    out.push(at);
    need = step;
  }
  if (out.length < N) out.push(p.at(-1));
  return { p: out, length };
}

const off = (q, poly, closed) => {
  let best = Infinity;
  for (let i = closed ? 0 : 1; i < poly.length; i++) { const a = poly.at(i - 1), b = poly[i]; best = Math.min(best, pointSegment(q[0], q[1], a[0], a[1], b[0], b[1])); }
  return best;
};
const mean = (list) => list.reduce((s, v) => s + v, 0) / list.length;

/** How far the points stray from a straight line between two of them. */
const stray = (p, a, b) => Math.max(...p.map((q) => pointSegment(q[0], q[1], a[0], a[1], b[0], b[1])));

/**
 * The straight line a hand meant: { from, to, doubt }, with doubt from 0 to 1, or null for a dot, a curve or a scribble.
 * Hands shake, bow from the wrist, and hook as the pen lands and lifts. So it takes steps of a few points, in which a
 * shake adds no length, fits a line through all of them, and judges only what is between the ends.
 */
function lineOf(pts) {
  const p = [[pts[0], pts[1]]];
  for (let i = 3; i < pts.length; i += 3) { const q = [pts[i], pts[i + 1]]; if (gap(p.at(-1), q) >= STEP) p.push(q); }
  if (p.length < 2) return null;
  const mx = mean(p.map((q) => q[0])), my = mean(p.map((q) => q[1]));
  let xx = 0, xy = 0, yy = 0;
  for (const [x, y] of p) { xx += (x - mx) ** 2; xy += (x - mx) * (y - my); yy += (y - my) ** 2; }
  const turn = Math.atan2(2 * xy, xx - yy) / 2, on = ([x, y], ux, uy) => (x - mx) * ux + (y - my) * uy;
  const c = Math.cos(turn), s = Math.sin(turn), cut = p.length < 6 ? 0 : Math.max(1, Math.round(p.length * 0.06)), mid = p.slice(cut, p.length - cut);
  const d = Math.abs(on(p.at(-1), c, s) - on(p[0], c, s)), run = Math.abs(on(mid.at(-1), c, s) - on(mid[0], c, s));
  let length = 0;
  for (let i = 1; i < mid.length; i++) length += gap(mid[i - 1], mid[i]);
  const doubt = Math.max(Math.max(...mid.map((q) => Math.abs(on(q, -s, c)))) / Math.max(4.5, Math.min(d * 0.07, 18)), (length / run - 1) / 0.18);
  if (d < 18 || !(doubt <= 1)) return null;
  const [, , ux, uy] = level([0, 0, c, s]), at = (q) => { const t = on(q, ux, uy); return [mx + ux * t, my + uy * t]; };
  return { from: at(p[0]), to: at([pts.at(-3), pts.at(-2)]), doubt };
}

function asLine(pts) {
  const line = lineOf(pts);
  return line && gap(line.from, line.to) >= SMALLEST ? { shape: 'line', pts: [...line.from, ...line.to], confidence: 1 - line.doubt * (1 - SURE) } : null;
}

/** How far behind the tip the head cuts across the shaft. */
function crossing(side, along) {
  let most = 0;
  for (let i = 1; i < side.length; i++) if (side[i - 1] * side[i] < 0) most = Math.max(most, -along[i]);
  return most;
}

/** One stroke: a straight shaft, then a head that comes back on both sides of its tip. */
function asArrow({ p, length }) {
  const tail = p[0];
  let tip = 0;
  for (let i = 1; i < p.length; i++) if (gap(tail, p[i]) > gap(tail, p[tip])) tip = i;
  // A flat head may reach past the tip, so look for the sharpest turn near there too.
  let best = null;
  for (let i = Math.round(N * 0.3); i < N * 0.95; i++) {
    const shaft = gap(tail, p[i]);
    if (shaft < SMALLEST || shaft < gap(tail, p[tip]) * 0.8) continue;
    // The head is judged against the last stretch of the shaft, because long arrows bow.
    const near = p[Math.round(i * 0.55)], run = gap(near, p[i]) || 1, ux = (p[i][0] - near[0]) / run, uy = (p[i][1] - near[1]) / run, head = p.slice(i);
    const side = head.map(([x, y]) => (x - p[i][0]) * uy - (y - p[i][1]) * ux), along = head.map(([x, y]) => (x - p[i][0]) * ux + (y - p[i][1]) * uy);
    const left = Math.max(...side) / shaft, right = -Math.min(...side) / shaft, back = -Math.min(...along) / shaft, over = Math.max(...along) / shaft;
    if (Math.min(left, right) < 0.035 || Math.max(left, right) > 0.8 || back < 0.05 || back > 0.8 || over > 0.35) continue;
    const far = along.indexOf(Math.max(...along)); // some people draw a barb first and the real tip after it
    if (over > 0.05 && Math.abs(side[far]) > shaft * 0.15) continue;
    const a = p[i - 4], b = p[Math.min(N - 1, i + 4)], t = p[i];
    if ((t[0] - a[0]) * (b[0] - t[0]) + (t[1] - a[1]) * (b[1] - t[1]) > 0) continue; // a tip is a sharp turn, not a loop
    if (crossing(side, along) > shaft * 0.22) continue; // a crossed loop, as in X or a deletion mark
    const wobble = stray(p.slice(0, i + 1), tail, p[i]) / shaft + over / 2 + Math.max(0, (length * (i / (N - 1))) / shaft - 1);
    if (!best || wobble < best.wobble) best = { wobble, tip: head[far] };
  }
  return best && { shape: 'arrow', pts: level([...tail, ...best.tip]), confidence: 1 - best.wobble / 0.8 };
}

/** The smallest box round the points, at any angle: its centre, half sizes and turn. */
function tightBox(p) {
  let best = null;
  for (let deg = 0; deg < 90; deg++) {
    const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, y] of p) { const u = x * c + y * s, v = y * c - x * s; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const area = (u1 - u0) * (v1 - v0) * (deg < 9 || deg > 81 ? 0.94 : 1); // upright unless clearly not
    if (!best || area < best.area) best = { area, deg, c, s, a: (u1 - u0) / 2, b: (v1 - v0) / 2, u: (u0 + u1) / 2, v: (v0 + v1) / 2 };
  }
  if (best.deg < 9 || best.deg > 81) { // straighten it
    const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    return { c: 1, s: 0, a: (x1 - x0) / 2, b: (y1 - y0) / 2, u: (x0 + x1) / 2, v: (y0 + y1) / 2 };
  }
  return best;
}
const boxCorners = ({ c, s, a, b, u, v }) => [[u - a, v - b], [u + a, v - b], [u + a, v + b], [u - a, v + b]].map(([x, y]) => [x * c - y * s, x * s + y * c]);

/** The n points of the stroke that enclose the most area, in drawing order: its corners, if it has any. */
function cornersOf(p, n) {
  const area = (q) => Math.abs(q.reduce((s, a, i) => { const b = q[(i + 1) % q.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
  let best = null, most = 0;
  const walk = (from, chosen) => {
    if (chosen.length === n) { const a = area(chosen.map((i) => p[i])); if (a > most) { most = a; best = chosen; } return; }
    for (let i = from; i < N; i += 4) walk(i + 4, [...chosen, i]);
  };
  walk(0, []);
  if (!best) return null;
  for (let i = 0; i < n; i++) for (let j = best[i] - 3; j <= best[i] + 3; j++) { // the search took every fourth point, so look beside each
    const near = best.with(i, (j + N) % N), a = area(near.map((k) => p[k]));
    if (a > most) { most = a; best = near; }
  }
  return { q: best.map((i) => p[i]), area: most };
}

function asRect({ p }) {
  const found = cornersOf(p, 4);
  if (!found) return null;
  const { q } = found, side = q.map((a, i) => { const b = q[(i + 1) % 4]; return [b[0] - a[0], b[1] - a[1]]; }), len = side.map(([x, y]) => Math.hypot(x, y));
  const skew = Math.max(...side.map(([x, y], i) => { const [u, v] = side[(i + 1) % 4]; return Math.abs(x * u + y * v) / (len[i] * len[(i + 1) % 4]); }));
  if (skew > 0.47) return null; // a corner over 28 degrees from square
  // Turn all four sides to point the same way, then take the average.
  const turn = (side[0][0] * side[1][1] - side[0][1] * side[1][0]) > 0 ? 1 : -1;
  const lean = side.map(([x, y], i) => [[x, y], [y * turn, -x * turn], [-x, -y], [-y * turn, x * turn]][i]).reduce(([a, b], [x, y]) => [a + x, b + y]);
  let deg = ((Math.atan2(lean[1], lean[0]) * 180 / Math.PI) % 180 + 180) % 180, a = (len[0] + len[2]) / 4, b = (len[1] + len[3]) / 4;
  if (deg >= 90) { deg -= 90; [a, b] = [b, a]; }
  if (deg > 81) { deg = 0; [a, b] = [b, a]; } else if (deg < 9) deg = 0;
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), x = mean(q.map((k) => k[0])), y = mean(q.map((k) => k[1]));
  const e = mean(p.map((r) => off(r, q, true))) / Math.sqrt(found.area);
  return { shape: 'rect', pts: boxCorners(evenSides({ c, s, a, b, u: x * c + y * s, v: y * c - x * s })).flat(), confidence: 1 - e / 0.1, around: 4 * (a + b), thin: Math.min(a, b) / Math.max(a, b) };
}

function asEllipse({ p }, box) {
  const { c, s, a, b, u, v } = box;
  const r = p.map(([x, y]) => Math.hypot((x * c + y * s - u) / a, (y * c - x * s - v) / b)), k = mean(r);
  const e = mean(r.map((x) => Math.abs(x / k - 1)));
  const fit = evenSides({ ...box, a: a * k, b: b * k });
  return { shape: 'ellipse', pts: boxCorners(fit).flat(), confidence: 1 - e / 0.2, around: Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b))), thin: Math.min(a, b) / Math.max(a, b) };
}

function asTriangle({ p }) {
  const found = cornersOf(p, 3);
  if (!found) return null;
  const { q: best, area: most } = found;
  const sides = best.map((a, i) => gap(a, best[(i + 1) % 3])), around = sides.reduce((x, y) => x + y);
  const offs = p.map((r) => off(r, best, true) / Math.sqrt(most * 2)), e = mean(offs);
  if (Math.max(...offs) > 0.25) return null; // loose ends, as in a crossed-out loop
  return { shape: 'triangle', pts: flatBase(best).flat(), confidence: 1 - e / 0.13, around, thin: (most * 2) / Math.max(...sides) ** 2 };
}

/** Nearly square or round becomes exactly so. */
const evenSides = (box) => { const { a, b } = box; if (Math.abs(a - b) > Math.max(a, b) * 0.1) return box; return { ...box, a: (a + b) / 2, b: (a + b) / 2 }; };

/** Within 4 degrees of level or upright counts as meant. */
export function level([x0, y0, x1, y1]) {
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
  if (dy < dx * 0.07) return [x0, y0, x1, y0];
  if (dx < dy * 0.07) return [x0, y0, x0, y1];
  return [x0, y0, x1, y1];
}

/** A highlighter stroke that was meant to be straight, as the points of one that is. Null for a dot, a curve or a scribble. */
export function straighten(pts) {
  const line = lineOf(pts);
  return line && linePoints(...line.from, ...line.to);
}
/** The points of a straight highlighter stroke. Many, since the lasso counts them. */
export function linePoints(x0, y0, x1, y1) {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 4)), out = [];
  for (let i = 0; i <= n; i++) out.push(Math.round((x0 + ((x1 - x0) * i) / n) * 100) / 100, Math.round((y0 + ((y1 - y0) * i) / n) * 100) / 100, 0.5);
  return out;
}

/** Corners in a box from 0 to 1. Those with many sides sit on a circle. */
const ring = (n, inner = 1) => Array.from({ length: n }, (_, i) => { const a = (i / n) * 2 * Math.PI - Math.PI / 2, r = (i % 2 ? inner : 1) / 2; return [0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a)]; }).flat();
const BOX = [0, 0, 1, 0, 1, 1, 0, 1];
const CORNERS = { triangle: [0.5, 0, 1, 1, 0, 1], rect: BOX, ellipse: BOX, diamond: [0.5, 0, 1, 0.5, 0.5, 1, 0, 0.5], pentagon: ring(5), hexagon: ring(6), star: ring(10, 0.45) };
/** The points of a shape drawn by dragging from one corner to the other. Nearly level becomes level, and nearly as wide as high becomes just as wide. */
export function between(shape, x0, y0, x1, y1) {
  if (shape === 'line' || shape === 'arrow') return level([x0, y0, x1, y1]);
  let w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
  if (Math.abs(w - h) < Math.max(w, h) * 0.08) w = h = Math.max(w, h);
  const x = x1 < x0 ? x0 - w : x0, y = y1 < y0 ? y0 - h : y0;
  return CORNERS[shape].map((v, i) => (i % 2 ? y + v * h : x + v * w));
}

function flatBase(tri) {
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3, [a, b] = [tri[i], tri[j]];
    if (Math.abs(a[1] - b[1]) < Math.abs(a[0] - b[0]) * 0.14) { const y = (a[1] + b[1]) / 2; return tri.map((q, k) => (k === i || k === j ? [q[0], y] : q)); }
  }
  return tri;
}

/** pts is a stroke's x, y, pressure list. Returns { shape, pts, confidence }, or null when unsure. */
export function recognise(pts) {
  const [x0, y0, x1, y1] = boundsOf(pts);
  if (Math.max(x1 - x0, y1 - y0) < SMALLEST) return null; // also keeps out dots, which have no length to divide
  const s = even(pts);
  let found = [asLine(pts)];
  if (gap(s.p[0], s.p.at(-1)) < s.length * 0.2) {
    const box = tightBox(s.p);
    // The pen must go round about once: twice is a scribble, and a word wanders further still.
    found = [asRect(s), asEllipse(s, box), asTriangle(s)].filter((f) => f && f.thin > 0.16 && s.length > f.around * 0.82 && s.length < f.around * 1.22);
  } else found.push(asArrow(s), asArrow(even(pts, 0))); // a small head can get lost with the shakes
  const best = found.filter(Boolean).sort((a, b) => b.confidence - a.confidence)[0];
  return best && best.confidence >= SURE ? { shape: best.shape, pts: best.pts, confidence: best.confidence } : null;
}

/** The snapped shape while the pen is still down: a line's end follows it, the others grow and shrink. */
export function adjust({ shape, pts }, from, to) {
  if (shape === 'line' || shape === 'arrow') return level([pts[0], pts[1], pts[2] + to.x - from.x, pts[3] + to.y - from.y]);
  const n = pts.length / 2, cx = pts.reduce((s, v, i) => (i % 2 ? s : s + v), 0) / n, cy = pts.reduce((s, v, i) => (i % 2 ? s + v : s), 0) / n;
  const k = Math.min(6, Math.max(0.2, Math.hypot(to.x - cx, to.y - cy) / (Math.hypot(from.x - cx, from.y - cy) || 1)));
  return pts.map((v, i) => (i % 2 ? cy + (v - cy) * k : cx + (v - cx) * k));
}
