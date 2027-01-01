// Pointer state machine: pen draws, fingers move the paper, a resting palm does
// nothing. It knows nothing about strokes; it only calls the handlers it is given.
// Rules are written out in docs/INK-ENGINE.md.
const PALM_MS = 450; // touches this soon after the pen was down are a palm
const TAP_MS = 280, TAP_PX = 12;

export class Input {
  constructor(el, on) {
    this.el = el;
    this.on = on;
    this.fingers = new Map();
    this.ignored = new Set();
    this.active = null; // { id, type } of the pointer using a tool
    this.pan = null; // pointer id panning by mouse
    this.penAt = -Infinity;
    this.space = false;
    this.gesture = null;
    this.resize();
    const opt = { passive: false };
    el.addEventListener('pointerdown', (e) => this.down(e), opt);
    el.addEventListener('pointermove', (e) => this.move(e), opt);
    el.addEventListener('pointerup', (e) => this.up(e, false));
    el.addEventListener('pointercancel', (e) => this.up(e, true));
    // If the system swallows the pen's lift, fingers must not stay locked out.
    el.addEventListener('lostpointercapture', (e) => { if (e.pointerType === 'pen' && this.penAt === Infinity) this.penAt = e.timeStamp; });
    el.addEventListener('pointerleave', () => this.on.hover(null));
    for (const t of ['pointerdown', 'pointerup', 'pointercancel']) el.addEventListener(t, (e) => e.pointerType === 'mouse' && this.on.point()); // after the handlers above
    el.addEventListener('wheel', (e) => this.wheel(e), opt);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    // Without these, iPadOS may hold back quick pen taps for Scribble and the text loupe.
    for (const t of ['touchstart', 'touchmove', 'touchend', 'gesturestart']) el.addEventListener(t, (e) => e.preventDefault(), opt);
  }

  /** Is this touch the resting hand? */
  palm(e) { return this.penAt === Infinity || e.timeStamp - this.penAt < PALM_MS; }

  resize() { this.rect = this.el.getBoundingClientRect(); }
  at(e) { return { x: e.clientX - this.rect.left, y: e.clientY - this.rect.top, p: e.pressure, t: e.timeStamp }; }

  down(e) {
    e.preventDefault();
    this.on.touchDown();
    try { this.el.setPointerCapture(e.pointerId); } catch { /* synthetic events have nothing to capture */ }
    const pt = this.at(e);
    if (e.pointerType === 'pen') {
      if (this.active) this.drop();
      for (const id of this.fingers.keys()) this.ignored.add(id); // a palm landed first
      this.fingers.clear();
      this.gesture = null;
      this.penAt = Infinity;
      this.on.penSeen();
      this.begin(e, pt, e.buttons & 32 ? 'eraser' : null);
    } else if (e.pointerType === 'touch') {
      if (this.palm(e)) { this.ignored.add(e.pointerId); return; }
      this.fingers.set(e.pointerId, pt);
      this.gesture ??= { t: e.timeStamp, most: 0, moved: 0, vx: 0, vy: 0 };
      this.gesture.most = Math.max(this.gesture.most, this.fingers.size);
      if (this.fingers.size === 1) { this.on.stopGlide(); if (this.on.fingerDraws()) this.begin(e, pt); }
      else if (this.active) this.drop(); // a second finger means zoom, not ink
    } else if (e.button === 1 || this.space) {
      this.pan = { id: e.pointerId, ...pt };
    } else if (e.button === 0) {
      this.begin(e, pt);
    }
  }

  begin(e, pt, tool = null) {
    if (this.on.start(pt, e.pointerType, tool)) this.active = { id: e.pointerId, type: e.pointerType };
    else if (e.pointerType === 'mouse') this.pan = { id: e.pointerId, ...pt };
  }

  drop() { this.active = null; this.on.cancel(); }

  move(e) {
    if (this.ignored.has(e.pointerId)) return;
    const pt = this.at(e);
    if (this.active?.id === e.pointerId) {
      // Do not filter these by pointerId: iPadOS 18.2 reports the wrong one.
      const all = e.getCoalescedEvents?.() ?? [];
      const ahead = e.pointerType === 'pen' ? e.getPredictedEvents?.() ?? [] : [];
      this.on.move((all.length ? all : [e]).map((c) => this.at(c)), ahead.slice(0, 3).map((c) => this.at(c)));
    } else if (this.pan?.id === e.pointerId) {
      this.on.pan(pt.x - this.pan.x, pt.y - this.pan.y);
      this.pan = { id: e.pointerId, ...pt };
    } else if (this.fingers.has(e.pointerId)) {
      this.drag(e.pointerId, pt);
    } else if (e.pointerType !== 'touch') {
      this.on.hover(pt, e.pointerType);
    }
  }

  drag(id, pt) {
    const before = [...this.fingers.values()], old = this.fingers.get(id), g = this.gesture;
    this.fingers.set(id, pt);
    const now = [...this.fingers.values()];
    g.moved += Math.hypot(pt.x - old.x, pt.y - old.y);
    if (g.most > 1 && g.moved < TAP_PX) return;
    const mean = (l) => ({ x: l.reduce((s, p) => s + p.x, 0) / l.length, y: l.reduce((s, p) => s + p.y, 0) / l.length });
    const a = mean(before), b = mean(now);
    this.on.pan(b.x - a.x, b.y - a.y);
    if (now.length > 1) {
      const d = (l) => Math.hypot(l[0].x - l[1].x, l[0].y - l[1].y);
      if (d(before) > 8) this.on.zoom(b.x, b.y, d(now) / d(before));
    }
    const dt = Math.max(1, pt.t - old.t), w = now.length; // velocity in px per ms, smoothed
    g.vx = g.vx * 0.7 + ((pt.x - old.x) / dt / w) * 0.3 * w;
    g.vy = g.vy * 0.7 + ((pt.y - old.y) / dt / w) * 0.3 * w;
    g.last = pt.t;
  }

  up(e, cancelled) {
    if (e.pointerType === 'pen') this.penAt = e.timeStamp;
    if (this.ignored.delete(e.pointerId)) return;
    const mine = this.active?.id === e.pointerId;
    if (mine) {
      this.active = null;
      // A system gesture can steal the pen mid-word. Keep that ink; drop a stolen finger's.
      if (cancelled && e.pointerType === 'touch') this.on.cancel();
      else this.on.end();
    }
    if (this.pan?.id === e.pointerId) { this.pan = null; this.on.settle(0, 0); }
    if (this.fingers.delete(e.pointerId) && !this.fingers.size) {
      const g = this.gesture;
      this.gesture = null;
      const tap = !cancelled && e.timeStamp - g.t < TAP_MS && g.moved < TAP_PX;
      if (tap && !mine) this.on.tap(g.most, this.at(e));
      if (!mine && !(tap && g.most > 1)) this.on.settle(...(e.timeStamp - (g.last ?? 0) < 60 && g.most === 1 ? [g.vx, g.vy] : [0, 0]));
    }
  }

  wheel(e) {
    e.preventDefault();
    const k = e.deltaMode === 1 ? 16 : 1, pt = this.at(e);
    if (e.ctrlKey || e.metaKey) this.on.zoom(pt.x, pt.y, Math.exp(-e.deltaY * k * 0.008));
    else this.on.pan(-e.deltaX * k, -e.deltaY * k);
    clearTimeout(this.wheelEnd);
    this.wheelEnd = setTimeout(() => this.on.settle(0, 0), 90);
  }
}
