// Small shared UI pieces: element helper, popover, toast, paper picker.
import { drawPaper } from '../core/render.js';
import { PAPERS, SIDES, SIZES, TEMPLATES, TONES, sizeOf } from '../core/model.js';
import { label } from './icons.js';
import { prefs } from './platform.js';

export const $ = (q) => document.querySelector(q);
export function el(tag, cls = '', text = '') {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text) n.textContent = text;
  return n;
}

/** A row in a menu: an icon, its words, and what it does. */
export function item(name, text, fn) {
  const b = el('button', 'item');
  b.innerHTML = label(name, text);
  b.onclick = () => { menu.close(); fn(); };
  return b;
}

export const menu = {
  open(at, content) {
    const was = this.at;
    this.close();
    if (was === at) return;
    const box = $('#menu');
    box.replaceChildren(content);
    box.hidden = false;
    this.at = at;
    const a = at.getBoundingClientRect(), b = box.getBoundingClientRect(), m = 10;
    const beside = a.height && at.closest('#dock') && innerWidth > 640;
    const tray = beside && at.closest('#dock').getBoundingClientRect(); // never over the other tools
    let x = beside ? (a.left < innerWidth / 2 ? Math.max(a.right, tray.right) + 14 : Math.min(a.left, tray.left) - b.width - 14) : a.right - b.width;
    let y = beside ? a.top : a.bottom + 8;
    if (y + b.height > innerHeight - m) y = beside ? innerHeight - m - b.height : a.top - b.height - 12;
    box.style.left = Math.max(m, Math.min(x, innerWidth - b.width - m)) + 'px';
    box.style.top = Math.max(m, y) + 'px';
  },
  close() { $('#menu').hidden = true; this.at = null; },
};
addEventListener('pointerdown', (e) => { if (menu.at && !e.target.closest('#menu') && !menu.at.contains(e.target)) menu.close(); }, true);

/**
 * Asks for a name, or for a yes when value is left out. yes is [icon, words] for the button.
 * Resolves to the name, to true, or to null if the person thought better of it.
 */
export function ask({ title, note = '', name = 'Name', value = null, hint = '', body = [], yes, no = 'Cancel' }) {
  const d = $('#ask'), field = $('#answer');
  $('#asktitle').textContent = title;
  $('#asknote').textContent = note;
  $('#asknote').hidden = !note;
  $('#askbody').replaceChildren(...body);
  $('#asklabel').hidden = value === null;
  $('#asklabel').firstChild.data = name;
  field.disabled = value === null;
  field.value = value ?? '';
  field.placeholder = hint;
  $('#askyes').innerHTML = label(...yes);
  $('#askno').innerHTML = label('close', no);
  return new Promise((ok) => {
    let out = null;
    $('#askno').onclick = () => d.close();
    d.querySelector('form').onsubmit = (e) => { e.preventDefault(); out = value === null ? true : field.value.trim() || hint || null; d.close(); };
    d.onclose = () => ok(out);
    d.showModal();
    if (value !== null) field.select();
  });
}

let gone;
export function toast(text, action, fn) {
  const box = $('#toast');
  box.replaceChildren(el('span', '', text));
  if (action) { const b = el('button', '', action); b.onclick = () => { box.hidden = true; fn(); }; box.append(b); }
  box.hidden = false;
  clearTimeout(gone);
  gone = setTimeout(() => (box.hidden = true), action ? 7000 : 3600);
}

const PAPER_NAMES = { ruled: 'Ruled', grid: 'Grid', dots: 'Dots', blank: 'Blank', split: 'Cue and summary', columns: 'Two columns', thirds: 'Three columns', boxes: 'Four boxes', checklist: 'Checklist', week: 'Week', music: 'Music' };
const TONE_NAMES = { white: 'White', canary: 'Canary', night: 'Night' };

/** A few buttons of which one is on. */
export function choice(label, options, value, set) {
  const box = el('fieldset', 'choice');
  box.append(el('legend', '', label));
  for (const [v, text] of options) {
    const b = el('button', '', text);
    b.type = 'button'; // some of these sit inside a form
    b.ariaPressed = v === value;
    b.onclick = () => { for (const o of box.querySelectorAll('button')) o.ariaPressed = o === b; set(v); };
    box.append(b);
  }
  return box;
}

const SIZE_NAMES = { a4: 'A4', letter: 'Letter', wide: 'A4, sideways', square: 'Square' }, UNITS = { mm: [72 / 25.4, 0], in: [72, 2] }; // points in one, and digits shown

/**
 * Chooses a page size: one with a name, or a width and height of your own. value and read() are a name or [w, h].
 * least is the smallest it may be. The form it sits in refuses to close on a size outside the limits.
 */
export function sizePicker(value, least = [0, 0]) {
  const box = el('div', 'sizer'), named = el('label', '', 'Page size'), list = el('select'), own = el('div', 'own'), low = least.map((v) => Math.max(v, SIDES[0]));
  let [w, h] = sizeOf(value), unit = prefs.get('unit', 'mm');
  for (const [id, name] of Object.entries(SIZE_NAMES)) { const o = new Option(name, id); o.disabled = SIZES[id].some((v, i) => v < least[i]); list.add(o); }
  list.add(new Option('Custom size', 'own'));
  list.className = 'size';
  list.value = Array.isArray(value) ? 'own' : value;
  named.append(list);
  const side = (name, i) => {
    const l = el('label', '', name), f = el('input');
    Object.assign(f, { type: 'number', inputMode: 'decimal', step: 'any', required: true, className: i ? 'high' : 'across' });
    f.oninput = () => { const v = f.valueAsNumber * UNITS[unit][0]; if (i) h = v; else w = v; };
    l.append(f);
    return [l, f];
  };
  const [wide, across] = side('Width', 0), [tall, high] = side('Height', 1), note = el('small');
  const show = () => {
    const [k, digits] = UNITS[unit], up = (v) => Math.ceil((v / k) * 10 ** digits) / 10 ** digits, most = Math.floor((SIDES[1] / k) * 10 ** digits) / 10 ** digits;
    [[across, w, low[0]], [high, h, low[1]]].forEach(([f, v, min]) => { f.min = up(min); f.max = most; f.value = Number.isFinite(v) ? +(v / k).toFixed(digits) : ''; f.disabled = list.value !== 'own'; });
    own.hidden = list.value !== 'own';
    note.textContent = `From ${up(low[0])} by ${up(low[1])} to ${most} by ${most} ${unit === 'mm' ? 'mm' : 'inches'}.${least.some((v) => v > SIDES[0]) ? ' What is on the page needs that much.' : ''}`;
  };
  list.onchange = () => { if (list.value !== 'own') [w, h] = SIZES[list.value]; show(); if (!own.hidden) across.select(); };
  own.append(wide, tall, choice('Measured in', [['mm', 'mm'], ['in', 'inches']], unit, (u) => { unit = u; prefs.set('unit', u); show(); }), note);
  box.append(named, own);
  show();
  return { box, read: () => (list.value === 'own' ? [w, h].map((v) => Math.round(v * 100) / 100) : list.value) };
}

/** Swatches drawn with the real paper renderer, so they can't drift from the page. */
export function paperPicker(value, onChange) {
  const state = { paper: value.paper, tone: value.tone }, box = el('div', 'papers');
  const draw = () => {
    const row = (title, list, key, names) => {
      const r = el('div', 'row');
      r.setAttribute('role', 'group');
      r.ariaLabel = title;
      for (const v of list) {
        const b = el('button', 'paper'), c = el('canvas'), look = { ...state, [key]: v, w: 240, h: 305 };
        b.type = 'button';
        c.width = 132; c.height = 168;
        const ctx = c.getContext('2d');
        ctx.scale(0.55, 0.55);
        drawPaper(ctx, look, 'notes', 4);
        b.ariaPressed = state[key] === v;
        b.append(c, el('span', '', names[v]));
        b.onclick = () => { state[key] = v; onChange({ [key]: v }); draw(); };
        r.append(b);
      }
      return [el('small', '', title), r];
    };
    const had = box.contains(document.activeElement) && document.activeElement.textContent;
    box.replaceChildren(...row('Plain', PAPERS.filter((p) => !TEMPLATES.includes(p)), 'paper', PAPER_NAMES), ...row('Templates', TEMPLATES, 'paper', PAPER_NAMES), ...row('Colour', TONES, 'tone', TONE_NAMES));
    if (had) [...box.querySelectorAll('button')].find((b) => b.textContent === had)?.focus(); // the keyboard stays where it was
  };
  draw();
  return box;
}
