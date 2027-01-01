// Draws a page onto any 2D context. The caller sets the transform so that one
// unit equals one page point.
import { INKS, outline } from './ink.js';
import { overlaps } from './geometry.js';

export const TONE = {
  white: { sheet: '#ffffff', line: '#c3cff0', margin: '#f2a0b8' },
  canary: { sheet: '#fff3b0', line: '#cdbb62', margin: '#e58a8a' },
  night: { sheet: '#1c2242', line: '#3a4373', margin: '#8a4a68' },
};
export const SECOND_SHEET = { sheet: '#ffdbe5', line: '#eba9bd', margin: '#c96d8b' };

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

/** mode: 'notes' | 'memory' | 'compare'. Skips ids in hide and strokes outside view. */
export function drawInk(ctx, page, { mode = 'notes', hide = null, view = null } = {}) {
  const show = (s) => (mode === 'compare' || s.layer === (mode === 'memory' ? 1 : 0)) && !hide?.has(s.id) && (!view || overlaps(s.box, view));
  const list = page.strokes.filter(show);
  const paint = (s) => {
    if (mode !== 'compare') return drawStroke(ctx, s);
    // First pass in pale carbon, second pass in rose: whatever stays pale was forgotten.
    if (s.layer === 0) drawStroke(ctx, s, page.tone === 'night' ? '#8f9fe8' : '#5a6fd0', s.tool === 'marker' ? 0.12 : 0.5);
    else drawStroke(ctx, s, page.tone === 'night' ? '#ff8fb1' : '#d4145a', s.tool === 'marker' ? 0.2 : 0.95);
  };
  for (const s of list) if (s.tool === 'marker') paint(s); // highlighter always sits under ink
  for (const s of list) if (s.tool !== 'marker') paint(s);
}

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

/** Whole page to a canvas, used for covers, thumbnails and PNG export. */
export function pageToCanvas(page, width, mode = 'notes', canvas = document.createElement('canvas')) {
  const k = width / page.w;
  canvas.width = Math.round(width);
  canvas.height = Math.round(page.h * k);
  const ctx = canvas.getContext('2d');
  ctx.scale(k, k);
  drawPaper(ctx, page, mode);
  drawInk(ctx, page, { mode });
  return canvas;
}
