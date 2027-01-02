// Everything that comes from outside is rebuilt here, field by field, before the app or the server
// believes it: backup files, and ops from other devices. Nothing unknown gets through.
import { clamp } from './geometry.js';
import { DASHES, INKS, makeStroke } from './ink.js';
import { BINDINGS, PICTURES, SIDES, SIZES, cleanTags, isPaper, isTone, webAddress } from './model.js';
import { LINK_COLOUR, SHAPES, makeObject } from './objects.js';
import { cleanSpans } from './sound.js';
import { FONTS } from './text.js';

export const num = (v, d) => (Number.isFinite(v) ? v : d);
export const pick = (v, list, d) => (list.includes(v) ? v : d);
export const side = (v, d) => clamp(num(v, d), 1, 20000); // the largest page a PDF allows is 14,400 points

/** newFile maps an old file id and the kind it must be to the one to use, or to nothing when that file is gone. */
export function background(b, newFile) {
  const fileId = b?.kind === 'pdf' && newFile(b.fileId, 'pdf');
  return fileId && Number.isInteger(b.index) && b.index >= 0 ? { background: { kind: 'pdf', fileId, index: b.index, rotate: pick(b.rotate, [0, 90, 180, 270], 0) } } : {};
}

const broken = ({ dash }) => DASHES.includes(dash) && { dash };
const colour = (v, d = '#1d2b6b') => (/^#[0-9a-f]{6}$/i.test(v) ? v : d);
const numbers = (list, n) => Array.isArray(list) && list.length === n && list.every((v) => Number.isFinite(v) && Math.abs(v) < 1e5);

/** One object, rebuilt field by field. Null if it makes no sense or its picture is gone. newPage maps an old page id to the one to use. */
export function object(o, newFile, newPage) {
  const layer = o?.layer ? 1 : 0;
  if (o?.type === 'shape') return Object.hasOwn(SHAPES, o.shape) && numbers(o.pts, SHAPES[o.shape] * 2) ? makeObject({ type: 'shape', layer, shape: o.shape, pts: o.pts, color: colour(o.color), size: clamp(num(o.size, 2), 0.2, 200), ...broken(o) }) : null;
  const f = o?.frame;
  if (!f || !numbers([f.x, f.y, f.w, f.h, f.angle], 5) || f.w <= 0 || f.h <= 0) return null;
  const base = { type: o.type, layer, frame: f };
  if (o.type === 'link') {
    const url = webAddress(o.to?.url), page = newPage(o.to?.page);
    return url || page ? makeObject({ ...base, color: colour(o.color, LINK_COLOUR), to: url ? { url } : { page } }) : null;
  }
  if (o.type === 'tape') return makeObject({ ...base, color: colour(o.color, '#ffce3a'), open: o.open === true });
  if (o.type === 'text') return typeof o.text === 'string' && o.text ? makeObject({ ...base, ...(o.locked === true && { locked: true }), text: o.text.slice(0, 20000), style: { size: clamp(num(o.style?.size, 16), 1, 1000), color: colour(o.style?.color), bold: o.style?.bold === true, align: pick(o.style?.align, ['left', 'centre', 'right'], 'left'), ...(typeof o.style?.font === 'string' && Object.hasOwn(FONTS, o.style.font) ? { font: o.style.font } : {}) } }) : null;
  const fileId = o.type === 'image' && newFile(o.fileId, 'image'), c = o.crop;
  return fileId && numbers(c, 4) && c[0] >= 0 && c[1] >= 0 && c[2] <= 1 && c[3] <= 1 && c[0] < c[2] && c[1] < c[3] ? makeObject({ ...base, fileId, crop: [...c] }) : null;
}

/** A notebook's page size: a name, or [w, h]. Undefined for anything else. */
export const sheetSize = (v) => (typeof v === 'string' && Object.hasOwn(SIZES, v) ? v : numbers(v, 2) ? v.map((n) => clamp(n, ...SIDES)) : undefined);

/** One stroke, or null if it cannot be drawn. */
export const stroke = (s, now = 0) => (typeof s?.tool === 'string' && Object.hasOwn(INKS, s.tool) && Array.isArray(s.pts) && s.pts.length >= 3 && s.pts.length % 3 === 0 && s.pts.every(Number.isFinite)
  ? makeStroke({ tool: s.tool, color: colour(s.color), size: num(s.size, 2), layer: s.layer ? 1 : 0, ...broken(s) }, s.pts, num(s.t, now), num(s.d, 0)) : null);

// ---------- ops, see core/sync.js. Files go by their sha256 here, because every device has its own ids for them.

const ID = /^[a-z][a-z0-9-]{1,60}$/i, SHA = /^[0-9a-f]{64}$/, MOST = 2 ** 48; // the highest clock. Far more than anyone can write, and safe to add to
const isId = (v, first) => typeof v === 'string' && ID.test(v) && v[0] === first;
const sha = (v) => (typeof v === 'string' && SHA.test(v) ? v : null);
const time = (v) => (Number.isFinite(v) && v >= 0 && v < 1e14 ? v : undefined);
const one = (list) => (v) => (list.includes(v) ? v : undefined);
const paper = (v) => (isPaper(v) ? v : undefined), tone = (v) => (isTone(v) ? v : undefined);
const words = (most) => (v) => (typeof v === 'string' ? v.slice(0, most) : undefined);
const orNull = (fn) => (v) => (v === null ? null : fn(v));

/** What may be set, by the first letter of its target. Each gives back a clean value, or undefined to refuse. */
const FIELDS = {
  n: { title: words(120), binding: one(BINDINGS), picture: one(PICTURES), size: sheetSize, paper, tone, tags: (v) => (Array.isArray(v) ? cleanTags(v) : undefined), favourite: one([true, false]), folder: words(120), deletedAt: orNull(time), created: time, updated: time },
  p: {
    rank: orNull((v) => (Number.isFinite(v) && v > 0 ? v : undefined)), paper, tone,
    sheet: (v) => (v && typeof v === 'object' ? { w: side(v.w, 595), h: side(v.h, 842), ...background(v.background, sha) } : undefined),
    outline: (v) => (Array.isArray(v) ? v.slice(0, 200).map((e) => ({ title: String(e?.title ?? '').slice(0, 200), level: clamp(Math.round(num(e?.level, 0)), 0, 4) })) : undefined),
  },
  r: { name: words(120), recording: orNull((v) => { const spans = cleanSpans(v?.spans), file = sha(v?.fileId), started = time(v?.started); return spans && file && started !== undefined ? { started, spans, fileId: file } : undefined; }) },
};

/** An op from someone else, rebuilt, or null if any part of it is wrong. All or nothing, so that no device keeps half of one. */
export function cleanOp(op, notebookId) {
  if (!op || !Number.isSafeInteger(op.clock) || op.clock < 1 || op.clock > MOST || !isId(op.device, 'd')) return null;
  const head = { device: op.device, clock: op.clock, kind: op.kind };
  if (op.kind === 'set') {
    const kind = typeof op.target === 'string' ? op.target[0] : '', check = Object.hasOwn(FIELDS, kind) && Object.hasOwn(FIELDS[kind], op.field) && FIELDS[kind][op.field];
    if (!check || !isId(op.target, kind) || (kind === 'n' && op.target !== notebookId)) return null;
    const value = check(op.value);
    return value === undefined ? null : { ...head, target: op.target, field: op.field, value };
  }
  if (op.kind !== 'ink' || !isId(op.pageId, 'p') || !Array.isArray(op.added) || !Array.isArray(op.removed) || op.added.length + op.removed.length > 5000) return null;
  const added = [];
  for (const row of op.added) {
    const [thing, rank] = Array.isArray(row) ? row : [], made = thing?.tool ? stroke(thing) : object(thing, sha, (id) => (isId(id, 'p') ? id : null));
    if (!made || !isId(thing.id, made.tool ? 's' : 'o') || !Number.isFinite(rank) || rank <= 0) return null;
    added.push([Object.freeze({ ...made, id: thing.id }), rank]);
  }
  return op.removed.every((id) => isId(id, 's') || isId(id, 'o')) ? { ...head, pageId: op.pageId, added, removed: [...op.removed] } : null;
}

/** The files an op needs, by sha256. */
export const filesOf = (op) => [...new Set((op.kind === 'ink' ? op.added.map(([s]) => s.fileId) : [op.value?.fileId, op.value?.background?.fileId]).filter(Boolean))];
