// Draws a page onto any 2D context. The caller sets the transform so that one
// unit equals one page point.
import { INKS, outline } from './ink.js';
import { boundsOf, mover, overlaps } from './geometry.js';
import { corners, drawLink, shapePath, tapePath } from './objects.js';
import { BASE, LINE, breakLines } from './text.js';

export const TONE = {
  white: { sheet: '#ffffff', line: '#c3cff0', margin: '#f2a0b8' },
  canary: { sheet: '#fff3b0', line: '#cdbb62', margin: '#e58a8a' },
  night: { sheet: '#1c2242', line: '#3a4373', margin: '#8a4a68' },
};
export const SECOND_SHEET = { sheet: '#ffe9f1', line: '#f0b9cc', margin: '#c96d8b' };

const paths = new WeakMap();
export function pathOf(stroke) {
  let p = paths.get(stroke);
  if (!p) paths.set(stroke, (p = outline(stroke, new Path2D())));
  return p;
}

export function drawStroke(ctx, s, color = s.color, alpha = INKS[s.tool].alpha) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fill(pathOf(s));
  ctx.globalAlpha = 1;
}

/**
 * Calls paint(thing, color, alpha) for every stroke and object a view shows, back to
 * front: pictures, highlighter, shapes, ink, text, links, tape. New ink can then go straight on
 * top unless text, a link or tape is there. A filled outline can never hide what was written.
 * mode: 'notes' | 'memory' | 'compare'. Skips ids in hide and anything outside view. pale(stroke)
 * says which ink a playing recording has not reached. Compare has its own shades and ignores it.
 */
export function eachThing(page, { mode = 'notes', hide = null, view = null, pale = null }, paint) {
  const both = mode === 'compare', night = page.tone === 'night';
  const show = (s) => (both || s.layer === (mode === 'memory' ? 1 : 0)) && !hide?.has(s.id) && (!view || overlaps(s.box, view));
  const ink = page.strokes.filter(show), objects = page.objects.filter(show), of = (type) => objects.filter((o) => o.type === type);
  // Compare: first pass in pale blue, second pass in rose. Whatever stays pale was forgotten.
  const one = (s, alpha, blue, rose) => {
    if (!both) paint(s, s.color ?? s.style?.color, pale && !s.type && pale(s) ? alpha * 0.22 : alpha);
    else if (s.layer === 0) paint(s, night ? '#8f9fe8' : '#5a6fd0', blue);
    else paint(s, night ? '#ff8fb1' : '#d4145a', rose);
  };
  for (const o of of('image')) one(o, 1, 0.5, 1);
  for (const s of ink) if (s.tool === 'marker') one(s, INKS.marker.alpha, 0.12, 0.2);
  for (const o of of('shape')) one(o, 1, 0.5, 0.95);
  for (const s of ink) if (s.tool !== 'marker') one(s, INKS[s.tool].alpha, 0.5, 0.95);
  for (const o of of('text')) one(o, 1, 0.6, 0.95);
  for (const o of of('link')) one(o, 1, 0.6, 0.95);
  for (const o of of('tape')) paint(o, o.color, o.open || both ? 0.25 : 1); // Compare is for checking, so nothing is covered there
}

/** pics(fileId) gives a picture as something a canvas can draw, or null while it is not ready. */
export const drawInk = (ctx, page, opt = {}) => eachThing(page, opt, (s, color, alpha) => (s.type ? drawObject(ctx, s, color, alpha, opt.pics) : drawStroke(ctx, s, color, alpha)));

// Arial and Helvetica have the same letter widths, and every PDF reader has Helvetica. So
// typed text needs no font file, and takes the same room on screen and in an export.
export const FONT = 'Arial, "Liberation Sans", Helvetica, sans-serif';
const fontOf = ({ size, bold }) => `${bold ? 700 : 400} ${size}px ${FONT}`;
let gauge = null;
const laid = new WeakMap();
/** The lines a text box breaks into, and how wide each is. */
export function textLines(o) {
  let lines = laid.get(o);
  if (!lines) {
    gauge ??= document.createElement('canvas').getContext('2d');
    gauge.font = fontOf(o.style);
    if ('textRendering' in gauge) gauge.textRendering = 'geometricPrecision'; // widths that do not depend on zoom
    const width = (s) => gauge.measureText(s).width;
    laid.set(o, (lines = breakLines(o.text, o.frame.w, width).map((text) => ({ text, width: width(text) }))));
  }
  return lines;
}
export const textHeight = (o) => textLines(o).length * LINE * o.style.size;
/** Where a line starts, from the left of its box. */
export const lineStart = (o, width) => (o.frame.w - width) * ({ centre: 0.5, right: 1 }[o.style.align] ?? 0);

/** Where each line of a text box is on the page, as search wants it. */
export function textRuns(o) {
  const { x, y, angle } = o.frame, lh = LINE * o.style.size;
  return textLines(o).map(({ text, width }, i) => {
    const left = x + lineStart(o, width), box = [left, y + i * lh, left + width, y + (i + 1) * lh];
    if (!angle) return { text, box };
    const mid = mover({ a: angle, ox: x + o.frame.w / 2, oy: y + o.frame.h / 2 })((box[0] + box[2]) / 2, (box[1] + box[3]) / 2);
    return { text, box: boundsOf(corners({ x: mid[0] - width / 2, y: mid[1] - lh / 2, w: width, h: lh, angle }).flatMap((p) => [...p, 0])) };
  });
}

const outlines = new WeakMap();
export function drawObject(ctx, o, color = o.color ?? o.style?.color, alpha = 1, pics = () => null) {
  if (o.type === 'link') { ctx.lineCap = ctx.lineJoin = 'round'; return drawLink(ctx, o, color, alpha); }
  ctx.globalAlpha = alpha;
  ctx.fillStyle = ctx.strokeStyle = color;
  if (o.type === 'shape' || o.type === 'tape') {
    let p = outlines.get(o);
    if (!p) outlines.set(o, (p = (o.type === 'shape' ? shapePath : tapePath)(o, new Path2D())));
    ctx.lineCap = ctx.lineJoin = 'round';
    if (o.type === 'tape') ctx.fill(p);
    if (o.type === 'tape') ctx.globalAlpha = 1;
    ctx.lineWidth = o.size ?? 1;
    if (o.type === 'shape' || alpha < 1) ctx.stroke(p);
    ctx.globalAlpha = 1;
    return;
  }
  const { x, y, w, h, angle } = o.frame;
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.translate(-w / 2, -h / 2);
  if (o.type === 'text') {
    const { size } = o.style;
    ctx.font = fontOf(o.style);
    if ('textRendering' in ctx) ctx.textRendering = 'geometricPrecision';
    textLines(o).forEach(({ text, width }, i) => ctx.fillText(text, lineStart(o, width), (i * LINE + BASE) * size));
  } else {
    const pic = pics(o.fileId), [x0, y0, x1, y1] = o.crop;
    if (pic) ctx.drawImage(pic, x0 * pic.width, y0 * pic.height, (x1 - x0) * pic.width, (y1 - y0) * pic.height, 0, 0, w, h);
    else { ctx.fillStyle = '#8ba0c4'; ctx.globalAlpha = alpha * 0.3; ctx.fillRect(0, 0, w, h); } // not loaded yet, or its file is gone
  }
  ctx.restore();
}

/** From memory hides everything you could copy from, and that includes the PDF. */
export const showsPdf = (page, mode) => !!page.background && mode !== 'memory';

export function drawPaper(ctx, page, mode = 'notes') {
  const tone = mode === 'memory' && page.tone !== 'night' ? SECOND_SHEET : TONE[page.tone] ?? TONE.white;
  const { w, h } = page;
  ctx.fillStyle = tone.sheet;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = ctx.fillStyle = tone.line;
  ctx.lineWidth = 0.6;
  const rows = (from, to, gap, x0 = 0, x1 = w) => { for (let y = from; y <= to; y += gap) { ctx.moveTo(x0, y); ctx.lineTo(x1, y); } };
  ctx.beginPath();
  if (page.paper === 'ruled') {
    rows(86, h - 30, 25);
    ctx.stroke();
    ctx.beginPath();
    ctx.strokeStyle = tone.margin;
    ctx.moveTo(64, 0); ctx.lineTo(64, h);
  } else if (page.paper === 'grid') {
    rows(18, h, 18);
    for (let x = 18; x < w; x += 18) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
  } else if (page.paper === 'dots') {
    for (let y = 18; y < h; y += 18) for (let x = 18; x < w; x += 18) { ctx.moveTo(x + 0.9, y); ctx.arc(x, y, 0.9, 0, 7); }
    ctx.fill();
    return;
  } else if (page.paper === 'split') {
    // Cue column on the left, summary strip at the foot.
    const cue = Math.round(w * 0.28), foot = h - 130;
    rows(86, foot - 12, 25, cue);
    ctx.stroke();
    ctx.beginPath();
    ctx.strokeStyle = tone.margin;
    ctx.lineWidth = 1;
    ctx.moveTo(cue, 0); ctx.lineTo(cue, foot);
    ctx.moveTo(0, foot); ctx.lineTo(w, foot);
  }
  ctx.stroke();
}

/** Whole page to a canvas, used for covers, thumbnails and PNG export. pdf is its background as a bitmap, if ready. pics is as for drawInk. */
export function pageToCanvas(page, width, mode = 'notes', canvas = document.createElement('canvas'), pdf = null, pics = undefined, pale = null) {
  const k = width / page.w;
  canvas.width = Math.round(width);
  canvas.height = Math.round(page.h * k);
  const ctx = canvas.getContext('2d');
  ctx.scale(k, k);
  drawPaper(ctx, page, mode);
  if (pdf && showsPdf(page, mode)) ctx.drawImage(pdf, 0, 0, page.w, page.h);
  drawInk(ctx, page, { mode, pics, pale });
  return canvas;
}
