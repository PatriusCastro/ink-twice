// A ruler that lies on the glass. Drag it to move it, drag an end to turn it. Ink
// that starts beside an edge runs along that edge.
import { $ } from './kit.js';

const HALF = 36; // half its width, in CSS pixels. Matches styles.css
const CLOSE = 20; // how near an edge ink must start

export class Ruler {
  /** resting() says whether a touch is a palm. */
  constructor(resting) {
    this.box = $('#ruler');
    this.angle = 0;
    let held = null;
    this.box.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (held || (e.pointerType === 'touch' && resting(e))) return;
      this.box.setPointerCapture(e.pointerId);
      const r = this.box.parentElement.getBoundingClientRect();
      held = { id: e.pointerId, left: r.left, top: r.top, x: e.clientX - r.left - this.x, y: e.clientY - r.top - this.y, end: +(e.target.closest('[data-end]')?.dataset.end ?? 0) };
    });
    this.box.addEventListener('pointermove', (e) => {
      if (held?.id !== e.pointerId) return;
      const x = e.clientX - held.left, y = e.clientY - held.top;
      if (held.end) {
        let deg = Math.atan2((y - this.y) * held.end, (x - this.x) * held.end) * 180 / Math.PI;
        const near = Math.round(deg / 45) * 45;
        if (Math.abs(deg - near) < 2.5) deg = near;
        this.angle = deg;
      } else { this.x = Math.min(innerWidth, Math.max(0, x - held.x)); this.y = Math.min(innerHeight, Math.max(0, y - held.y)); }
      this.place();
    });
    for (const ev of ['pointerup', 'pointercancel']) this.box.addEventListener(ev, (e) => { if (held?.id === e.pointerId) held = null; });
    for (const ev of ['touchstart', 'touchmove']) this.box.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
  }

  get on() { return !this.box.hidden; }

  toggle(on = !this.on) {
    this.box.hidden = !on;
    if (!on) return;
    const { clientWidth: w, clientHeight: h } = this.box.parentElement;
    if (!(this.x < w && this.y < h)) { this.x = w / 2; this.y = h / 2; }
    this.half = this.box.offsetWidth / 2;
    this.place();
  }

  place() {
    this.box.style.transform = `translate(${this.x}px, ${this.y}px) translate(-50%, -50%) rotate(${this.angle}deg)`;
    const shown = ((Math.round(-this.angle) % 180) + 180) % 180;
    $('#angle').textContent = `${shown}°`;
  }

  /** For ink that starts here: a function that moves a point onto the edge, or null if no edge is close. wide is half the line's width. */
  edge(pt, wide) {
    if (!this.on) return null;
    const c = Math.cos(this.angle * Math.PI / 180), s = Math.sin(this.angle * Math.PI / 180);
    const along = (p) => (p.x - this.x) * c + (p.y - this.y) * s, v = (pt.y - this.y) * c - (pt.x - this.x) * s;
    if (Math.abs(Math.abs(v) - HALF) > CLOSE || Math.abs(along(pt)) > this.half + CLOSE) return null;
    const keep = Math.sign(v) * (HALF + wide);
    return (p) => { const u = along(p); return { ...p, x: this.x + u * c - keep * s, y: this.y + u * s + keep * c }; };
  }
}
