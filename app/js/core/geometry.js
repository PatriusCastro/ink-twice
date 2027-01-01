// Pure geometry helpers. No DOM, no state. All units are page points unless noted.

/** Distance from point (px,py) to segment (ax,ay)-(bx,by). */
export function pointSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function side(ax, ay, bx, by, cx, cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

/** Shortest distance between segments a-b and c-d. Zero when they cross. */
export function segmentSegment(ax, ay, bx, by, cx, cy, dx, dy) {
  const s1 = side(ax, ay, bx, by, cx, cy), s2 = side(ax, ay, bx, by, dx, dy);
  const s3 = side(cx, cy, dx, dy, ax, ay), s4 = side(cx, cy, dx, dy, bx, by);
  if (s1 * s2 < 0 && s3 * s4 < 0) return 0;
  return Math.min(
    pointSegment(ax, ay, cx, cy, dx, dy), pointSegment(bx, by, cx, cy, dx, dy),
    pointSegment(cx, cy, ax, ay, bx, by), pointSegment(dx, dy, ax, ay, bx, by));
}

/** Even-odd test. poly is a flat [x0,y0,x1,y1,...] array. */
export function inPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Bounding box of flat [x,y,p,...] samples, grown by pad. */
export function boundsOf(pts, pad = 0) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    if (pts[i] < x0) x0 = pts[i];
    if (pts[i] > x1) x1 = pts[i];
    if (pts[i + 1] < y0) y0 = pts[i + 1];
    if (pts[i + 1] > y1) y1 = pts[i + 1];
  }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}

export const overlaps = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

export function unionBounds(boxes) {
  return boxes.reduce((u, b) => [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])],
    [Infinity, Infinity, -Infinity, -Infinity]);
}

/** Moves a point by { k, a, ox, oy, dx, dy }: scale and turn about (ox,oy), then shift. a is degrees, clockwise. */
export function mover({ dx = 0, dy = 0, k = 1, a = 0, ox = 0, oy = 0 }) {
  const c = Math.cos(a * Math.PI / 180) * k, s = Math.sin(a * Math.PI / 180) * k;
  return (x, y) => [ox + (x - ox) * c - (y - oy) * s + dx, oy + (x - ox) * s + (y - oy) * c + dy];
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
