// Small shared UI pieces: element helper, popover, toast, paper picker.
import { fromHsv, screenColours, toHsv } from '../core/colour.js';
import { drawPaper, toneOf } from '../core/render.js';
import { LINE_WIDTHS, PLAIN, SIDES, SIZES, TEMPLATES, TONES, isTone, paperName, readPaper, sizeOf } from '../core/model.js';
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
  /** Moves up if it grew past the end of the screen. */
  fit() { const box = $('#menu'), b = box.getBoundingClientRect(); if (this.at && b.bottom > innerHeight - 10) box.style.top = Math.max(10, innerHeight - 10 - b.height) + 'px'; },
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

/** Covers the screen until what it returns is called. text says what is happening. */
export function loading(text) {
  const box = $('#loading');
  box.querySelector('span').textContent = text;
  box.hidden = false;
  return () => { box.hidden = true; };
}
/** The same sign, small, to lay over a page. */
export function waiting(text) {
  const box = el('div', 'wait'), sign = $('#loading .loader').cloneNode(true);
  sign.querySelector('span').textContent = text;
  sign.querySelector('small').remove();
  box.append(sign);
  return box;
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

export const INK = ['#1d2b6b', '#15171f', '#d4145a', '#0f7a5a', '#d93a1f', '#2f86d6', '#8a4b1f', '#f4f6ff'];
export const INK_NAMES = ['Carbon blue', 'Black', 'Rose', 'Green', 'Tomato', 'Sky', 'Brown', 'White'];
const PAPER_NAMES = { ruled: 'Ruled', grid: 'Grid', dots: 'Dots', blank: 'Blank', split: 'Cue and summary', boxes: 'Four boxes', checklist: 'Checklist', week: 'Week', music: 'Music' };
const PAGE = { '#fbf1de': 'Cream', '#fde4ea': 'Rose', '#e0f3e4': 'Mint', '#dfeefb': 'Sky', '#ebe4fa': 'Lilac', '#e8eaee': 'Grey', '#15171f': 'Black' }; // page colours, soft enough to write on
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

/**
 * A colour wheel with a brightness slider, behind a button. Use it like an input: it has a value, calls oninput
 * while a finger moves and onchange when it lifts. box is what to put on screen.
 */
export function mixer(words, open = false) {
  const box = el('div', 'mixer'), button = el('button', 'mix', words), swatch = el('i'), body = el('div'), wheel = el('div', 'wheel'), dot = el('i'), slide = el('label', 'slide', 'Brightness'), range = el('input');
  let hue = 0, strong = 0, bright = 1, now = '#ffffff', dimmed = false; // dimmed: the brightness was set by hand
  const draw = () => {
    const a = hue * Math.PI / 180, full = fromHsv(hue, strong, 1);
    dot.style.left = 50 + 50 * strong * Math.cos(a) + '%';
    dot.style.top = 50 + 50 * strong * Math.sin(a) + '%';
    box.style.setProperty('--c', now);
    box.style.setProperty('--full', full);
    range.value = bright;
    wheel.setAttribute('aria-valuenow', Math.round(hue));
    wheel.setAttribute('aria-valuetext', `Hue ${Math.round(hue)} degrees, strength ${Math.round(strong * 100)} percent`);
  };
  const self = {
    box, oninput: null, onchange: null,
    get value() { return now; },
    set value(hex) { if (hex !== now) { [hue, strong, bright] = toHsv(hex); now = hex; dimmed = false; } draw(); },
  };
  const move = () => { now = fromHsv(hue, strong, bright); draw(); self.oninput?.(); };
  const turn = (h, s) => { hue = (h + 360) % 360; strong = Math.max(0, Math.min(1, s)); if (!dimmed) bright = 1; move(); }; // from black, say, you get the colour you touch
  const at = (e) => { const r = wheel.getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2; turn(Math.atan2(y, x) * 180 / Math.PI, Math.hypot(x, y) / (r.width / 2)); };
  let held = null;
  wheel.onpointerdown = (e) => { if (held !== null || e.button) return; held = e.pointerId; wheel.setPointerCapture(held); at(e); };
  wheel.onpointermove = (e) => { if (e.pointerId === held) at(e); };
  wheel.onpointerup = wheel.onpointercancel = (e) => { if (e.pointerId !== held) return; held = null; self.onchange?.(); };
  wheel.onkeydown = (e) => {
    const [h, s] = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 0.05], ArrowDown: [0, -0.05] }[e.key] ?? [];
    if (h === undefined) return;
    e.preventDefault();
    e.stopPropagation(); // the page would turn
    turn(hue + h, strong + s);
    self.onchange?.();
  };
  Object.assign(wheel, { tabIndex: 0, role: 'slider', ariaLabel: 'Colour wheel', ariaValueMin: 0, ariaValueMax: 360 });
  Object.assign(range, { type: 'range', min: 0, max: 1, step: 0.01 });
  range.oninput = () => { bright = +range.value; dimmed = true; move(); };
  range.onchange = () => self.onchange?.();
  button.type = 'button';
  const show = (on) => { body.hidden = !on; button.ariaExpanded = on; };
  button.onclick = () => { show(body.hidden); menu.fit(); if (!body.hidden) body.scrollIntoView({ block: 'nearest' }); };
  button.append(swatch);
  wheel.append(dot);
  slide.append(range);
  body.append(wheel, slide);
  box.append(button, body);
  show(open);
  return self;
}

/** Dots for some colours and a wheel for the rest. list is of [colour, name], and pick gets the colour of a dot. */
export function colourPicker(title, list, mixing, pick) {
  const dots = el('div', 'row'), input = mixer(mixing);
  dots.setAttribute('role', 'group');
  dots.ariaLabel = title;
  for (const [c, name] of list) {
    const b = el('button', 'ink');
    b.type = 'button';
    b.ariaLabel = b.title = name;
    b.onclick = () => pick(c);
    dots.append(b);
  }
  return { dots, mix: input.box, input, show: (now, own) => { [...dots.children].forEach((b, i) => { b.style.setProperty('--c', list[i][0] ?? own); b.ariaPressed = list[i][0] === now; }); input.value = now ?? own; } };
}

const SCREENS = { '#eadfcb': 'Sand', '#f6d3dd': 'Rose', '#cfe3d2': 'Sage', '#dcd2f2': 'Lilac', '#d9dde3': 'Grey', '#2b313c': 'Slate', '#16352b': 'Forest', '#33193a': 'Plum', '#0d0d0f': 'Black' };
const bars = [...(globalThis.document?.querySelectorAll('meta[name=theme-color]') ?? [])].map((m) => [m, m.content]);
const ownScreen = () => { const c = prefs.get('screen', null); return isTone(c) && c[0] === '#' ? c : null; };

/** Gives the screen round the page and the shelf the colour chosen on this device. Without one it follows the device's day and night. */
export function paintScreen() {
  const color = ownScreen(), { style } = document.documentElement, { dark, vars } = color ? screenColours(color) : { vars: {} };
  for (const name of Object.keys(screenColours('#000000').vars)) if (vars[name]) style.setProperty('--' + name, vars[name]); else style.removeProperty('--' + name);
  style.colorScheme = color ? (dark ? 'dark' : 'light') : '';
  for (const [m, usual] of bars) m.content = color ?? usual;
}

export function screenMenu(at) {
  const box = el('div', 'inkmenu screens'), set = (c) => { prefs.set('screen', c); paintScreen(); draw(); };
  const pick = colourPicker('Screen colours', Object.entries(SCREENS), 'Mix a colour', set), normal = item('again', 'Back to normal', () => set(null));
  pick.input.oninput = () => set(pick.input.value);
  const draw = () => { const c = ownScreen(); pick.show(c, '#c3dafb'); normal.hidden = !c; };
  box.append(el('strong', '', 'Screen colour'), pick.dots, pick.mix, normal, el('small', '', 'For the shelf and the space round your pages, on this device.'));
  draw();
  menu.open(at, box);
}

/** Swatches drawn with the real paper renderer, so they can't drift from the page. */
export function paperPicker(value, onChange) {
  const state = { paper: value.paper, tone: value.tone }, box = el('div', 'papers'), above = el('div'), line = el('div'), below = el('div'), page = el('div');
  let last = { plain: 'ruled', n: 1, width: 1 }; // the last plain paper and column lines picked. A template has neither, so they are kept for after it
  const named = (more) => ({ paper: paperName({ ...last, ...more }) });
  const set = (change) => { Object.assign(state, change); onChange(change); draw(); };

  // These are never rebuilt, or a finger would lose the slider. The pictures follow at once, and the page changes when you let go, as one step to undo.
  const live = (input, key, change) => { input.oninput = () => { Object.assign(state, change()); draw(); }; input.onchange = () => onChange({ [key]: state[key] }); };
  const colours = (title, list, mixing, key, change) => {
    const p = colourPicker(title, list, mixing, (c) => set(change(c)));
    live(p.input, key, () => change(p.input.value));
    return p;
  };
  const lines = colours('Colour of the column lines', [[undefined, 'The paper\'s own'], ...INK.slice(0, 6).map((c, i) => [c, INK_NAMES[i]])], 'Mix a line colour', 'paper', (color) => named({ color }));
  const sheets = colours('More page colours', Object.entries(PAGE), 'Mix a page colour', 'tone', (tone) => ({ tone }));
  const slide = el('label', 'slide', 'Line width'), range = el('input');
  Object.assign(range, { type: 'range', min: LINE_WIDTHS[0], max: LINE_WIDTHS[1], step: 0.5 });
  live(range, 'paper', () => named({ width: +range.value }));
  slide.append(range);
  line.append(el('small', '', 'Column lines'), lines.dots, lines.mix, slide);
  page.append(sheets.dots, sheets.mix);
  box.append(above, line, below, page);

  const draw = () => {
    const now = readPaper(state.paper), { n } = now, tone = toneOf(state.tone);
    if (n > 1) last = now; else if (n) last = { ...last, n, plain: now.plain };
    line.hidden = !(n > 1);
    lines.show(last.color, tone.margin);
    sheets.show(tone.sheet);
    range.value = last.width;
    const row = (title, list) => { // list is of [name, what it changes, is it on]
      const r = el('div', 'row');
      r.setAttribute('role', 'group');
      r.ariaLabel = title;
      for (const [name, change, on, shown = change] of list) {
        const b = el('button', 'paper'), c = el('canvas'), look = { ...state, ...shown, w: 240, h: 305 };
        b.type = 'button';
        c.width = 132; c.height = 168;
        const ctx = c.getContext('2d');
        ctx.scale(0.55, 0.55);
        drawPaper(ctx, look, 'notes', 4);
        b.ariaPressed = !!on;
        b.append(c, el('span', '', name));
        b.onclick = () => set(change);
        r.append(b);
      }
      return [el('small', '', title), r];
    };
    const had = (above.contains(document.activeElement) || below.contains(document.activeElement)) && document.activeElement.textContent;
    above.replaceChildren(
      ...row('Plain', PLAIN.map((p) => [PAPER_NAMES[p], named({ plain: p, n: n ?? 1 }), n && p === last.plain, { paper: p }])), // another paper keeps the columns
      ...row('Columns', ['None', 'Two', 'Three'].map((name, i) => [name, named({ n: i + 1 }), n === i + 1])),
    );
    below.replaceChildren(
      ...row('Templates', TEMPLATES.map((p) => [PAPER_NAMES[p], { paper: p }, p === state.paper])),
      ...row('Page colour', TONES.map((t) => [TONE_NAMES[t], { tone: t }, t === state.tone])),
    );
    if (had) [...box.querySelectorAll('button')].find((b) => b.textContent === had)?.focus(); // the keyboard stays where it was
  };
  draw();
  return box;
}
