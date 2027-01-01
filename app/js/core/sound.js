// Ties the clock on the wall to the time in a recording. Strokes know when they were
// written, a recording knows when it ran, and pauses are the gaps between its spans.
// A span is { at, offset, length } in ms: at on the clock, offset in the sound.

/** Keeps the spans while a recording runs. */
export class Clock {
  constructor() { this.past = []; this.since = null; }
  get running() { return this.since !== null; }
  start(at) { this.since ??= at; }
  /** The sound began later than start() thought. Not before then, and not once there was a pause. */
  began(at) { if (this.running && !this.past.length) this.since = Math.max(this.since, at); }
  pause(at) { this.past = this.spans(at); this.since = null; }
  /** Every span so far, the running one cut at this moment. */
  spans(at) { return this.running ? [...this.past, { at: this.since, offset: lengthOf(this.past), length: Math.max(0, at - this.since) }] : this.past; }
}

/**
 * Works out when sound really began, from a start event that may itself be late because the page was busy.
 * Call tick() every few ms while waiting. The event cannot have been waiting while the page was free, so the last
 * moment it was free is the soonest the event can have come.
 */
export class Wait {
  constructor(at) { this.last = this.calm = this.free = at; }
  tick(now) {
    if (now - this.last > 40) this.calm = now; // the page was busy until now
    if (now - this.calm > 30) this.free = now; // free long enough that nothing can still be queued
    this.last = now;
  }
}

export const lengthOf = (spans) => { const last = spans.at(-1); return last ? last.offset + last.length : 0; };

/** Where in the sound a clock time falls. In a pause it is the moment the sound goes on. Null before the start and after the end. */
export function soundAt(spans, t) {
  const next = spans.find((s) => t <= s.at + s.length / (s.rate ?? 1));
  if (!next || t < spans[0].at) return null;
  return next.offset + Math.max(0, t - next.at) * (next.rate ?? 1);
}

/**
 * Corrects spans by how long the sound really is. A small difference is two clocks
 * drifting apart, and is spread out: rate is how fast the sound ran against the clock. A large one means the end is wrong: the device
 * slept, or the app was killed.
 */
export function fit(spans, duration) {
  const total = lengthOf(spans);
  if (!(duration > 0 && duration < Infinity) || !total) return spans;
  const k = duration / total;
  if (Math.abs(duration - total) < Math.max(300, total * 0.001)) return spans.map((s) => ({ at: s.at, offset: s.offset * k, length: s.length * k, rate: k }));
  return spans.map((s, i) => (i === spans.length - 1 ? { ...s, length: Math.max(0, duration - s.offset) } : s));
}

/** Spans from a file, or null if they make no sense. */
export function cleanSpans(list) {
  if (!Array.isArray(list) || !list.length || list.length > 5000) return null;
  const out = [];
  for (const s of list) {
    if (![s?.at, s?.length].every((v) => Number.isFinite(v) && v >= 0 && v < 1e14)) return null;
    const last = out.at(-1);
    if (last && s.at < last.at + last.length) return null;
    out.push({ at: s.at, offset: lengthOf(out), length: s.length });
  }
  return out;
}

/** 4:05, or 1:04:05. */
export function clockText(ms) {
  const s = Math.max(0, Math.floor(ms / 1000)), two = (n) => String(n).padStart(2, '0');
  return s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}
