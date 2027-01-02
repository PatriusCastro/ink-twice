// Erasing and lasso selection. Pure functions over immutable strokes.
import { inPolygon, overlaps, pointSegment, segmentSegment } from './geometry.js';
import { INKS, makeStroke } from './ink.js';

const reach = (s, p) => INKS[s.tool].radius(s.size, p);

/** Does the eraser, swept from a to b with radius r, touch this stroke? */
export function touches(s, ax, ay, bx, by, r) {
  const swept = [Math.min(ax, bx) - r, Math.min(ay, by) - r, Math.max(ax, bx) + r, Math.max(ay, by) + r];
  if (!overlaps(s.box, swept)) return false;
  const { pts } = s;
  if (pts.length === 3) return pointSegment(pts[0], pts[1], ax, ay, bx, by) < r + reach(s, pts[2]);
  for (let i = 3; i < pts.length; i += 3) {
    if (segmentSegment(pts[i - 3], pts[i - 2], pts[i], pts[i + 1], ax, ay, bx, by) < r + reach(s, pts[i + 2])) return true;
  }
  return false;
}

/** Rubs out only what is under the eraser. Returns the surviving pieces. */
export function rubOut(s, ax, ay, bx, by, r) {
  const dense = densify(s.pts, 1);
  const pieces = [];
  let run = [];
  const close = () => {
    if (run.length >= 6) pieces.push(makeStroke(s, run, s.t, s.d));
    run = [];
  };
  for (let i = 0; i < dense.length; i += 3) {
    if (pointSegment(dense[i], dense[i + 1], ax, ay, bx, by) < r) close();
    else run.push(dense[i], dense[i + 1], dense[i + 2]);
  }
  close();
  return pieces;
}

function densify(pts, gap) {
  const out = [pts[0], pts[1], pts[2]];
  for (let i = 3; i < pts.length; i += 3) {
    const n = Math.ceil(Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]) / gap) || 1;
    for (let k = 1; k <= n; k++) for (let c = 0; c < 3; c++) out.push(pts[i - 3 + c] + ((pts[i + c] - pts[i - 3 + c]) * k) / n);
  }
  return out;
}

/** What someone would call it: pen, marker, or the type of an object. The lasso can leave kinds alone. */
export const kindOf = (thing) => thing.type ?? (thing.tool === 'marker' ? 'marker' : 'pen');

/** A stroke is caught when at least half its samples fall inside the loop. */
export function caught(s, poly) {
  let n = 0;
  for (let i = 0; i < s.pts.length; i += 3) if (inPolygon(s.pts[i], s.pts[i + 1], poly)) n++;
  return n * 6 >= s.pts.length;
}
