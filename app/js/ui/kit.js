// Small shared UI pieces: element helper, popover, toast, paper picker.
import { drawPaper } from '../core/render.js';
import { label } from './icons.js';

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
    let x = beside ? (a.left < innerWidth / 2 ? a.right + 14 : a.left - b.width - 14) : a.right - b.width;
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
export function ask({ title, note = '', value = null, hint = '', yes, no = 'Cancel' }) {
  const d = $('#ask'), field = $('#answer');
  $('#asktitle').textContent = title;
  $('#asknote').textContent = note;
  $('#asknote').hidden = !note;
  $('#asklabel').hidden = value === null;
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

const PAPER_NAMES = { ruled: 'Ruled', grid: 'Grid', dots: 'Dots', split: 'Cue and summary', blank: 'Blank' };
const TONE_NAMES = { white: 'White', canary: 'Canary', night: 'Night' };

/** Two rows of swatches drawn with the real paper renderer, so they can't drift from the page. */
export function paperPicker(papers, tones, value, onChange) {
  const state = { paper: value.paper, tone: value.tone }, box = el('div', 'papers');
  const draw = () => {
    const row = (list, key, names) => {
      const r = el('div', 'row');
      for (const v of list) {
        const b = el('button', 'paper'), c = el('canvas'), look = { ...state, [key]: v, w: 240, h: 305 };
        b.type = 'button';
        c.width = 132; c.height = 168;
        const ctx = c.getContext('2d');
        ctx.scale(0.55, 0.55);
        drawPaper(ctx, look);
        b.ariaPressed = state[key] === v;
        b.append(c, el('span', '', names[v]));
        b.onclick = () => { state[key] = v; onChange({ [key]: v }); draw(); };
        r.append(b);
      }
      return r;
    };
    box.replaceChildren(row(papers, 'paper', PAPER_NAMES), row(tones, 'tone', TONE_NAMES));
  };
  draw();
  return box;
}
