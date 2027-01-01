// Recording and playback for the open notebook: the red counter in the top bar, the
// list of recordings, and the player. Ink follows the sound through pale().
import { newId } from '../core/ink.js';
import { Clock, Wait, clockText, fit, lengthOf, soundAt } from '../core/sound.js';
import { finish, hold, keep } from '../data/sound.js';
import * as store from '../data/store.js';
import { icon, label } from './icons.js';
import { $, ask, el, item, menu, toast } from './kit.js';
import { canRecord, openMic, prefs, soundType, stayAwake } from './platform.js';

const PIECE = 2000; // sound reaches storage this often, so a crash costs about this much
const SILENT = 10000; // no sound for this long means the microphone is gone, whatever the browser says
const EVENT_LAG = 70; // the browser says that recording began about this long after it did. Measured in Chrome
const LEAD = 2000; // start this long before a stroke: people write what was just said
const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const nameOf = (r) => r.name || new Date(r.started).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export class Sound {
  /** moved(from, to) is told how far playback has come, in ms. changed() when the notebook has a new recording. busy() is true while the pen is down. */
  constructor({ moved, changed, busy }) {
    Object.assign(this, { moved, changed, busy, list: [], book: null, tape: null, rec: null, spans: [], offset: 0 });
    $('#soundbtn').innerHTML = icon('mic');
    $('#soundbtn').onclick = (e) => this.menu(e.currentTarget);
    $('#recpause').onclick = () => (this.tape.clock.running ? this.pause() : this.resume());
    $('#recstop').innerHTML = icon('stop');
    $('#recstop').onclick = () => this.stop();
    $('#play').onclick = () => (this.audio.paused ? this.start() : this.audio.pause());
    $('#speed').onclick = (e) => this.speedMenu(e.currentTarget);
    $('#closeplayer').innerHTML = icon('close');
    $('#closeplayer').onclick = () => this.closePlayer();
    const at = $('#playat');
    at.oninput = () => { this.sliding = true; this.seek(+at.value); };
    at.onchange = () => { this.sliding = false; };
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.tape?.clock.running) try { this.tape.recorder.requestData(); } catch { /* it has just stopped */ } });
  }

  /** True while the player is open, when a tap on ink means "play this". */
  get on() { return !!this.rec; }

  async open(book) {
    this.book = book;
    this.list = [];
    await this.reload();
  }

  async reload() {
    const { book } = this, list = book ? await store.recordingsOf(book.id).catch(() => []) : [];
    if (this.book === book) this.list = list.filter((r) => r.fileId);
  }

  async close() {
    this.closePlayer();
    if (this.tape) await this.stop('Recording stopped and saved.');
    this.book = null;
  }

  // ---------- the list

  menu(at) {
    const box = el('div', 'more sounds');
    box.append(item('mic', 'Record', () => this.record()));
    if (!this.list.length) box.append(el('small', '', 'Record while you write. Later, tap your ink to hear what was being said.'));
    for (const r of [...this.list].reverse()) {
      const line = el('div', 'entry'), go = el('button', 'goes'), more = el('button', 'dots2');
      go.innerHTML = icon('play', 20);
      go.append(el('span', '', nameOf(r)), el('small', '', clockText(lengthOf(r.spans))));
      go.onclick = () => { menu.close(); this.play(r, 0); };
      more.innerHTML = icon('more', 20);
      more.ariaLabel = `More for ${nameOf(r)}`;
      more.onclick = () => {
        const list = el('div', 'more');
        list.append(item('edit', 'Rename', async () => {
          const name = await ask({ title: 'Rename recording', value: r.name, hint: nameOf({ ...r, name: '' }), yes: ['check', 'Save'] });
          if (name === null) return;
          await store.save({ recordings: [{ ...r, name }] });
          this.reload();
        }), item('trash', 'Delete recording', () => this.remove(r)));
        menu.close();
        menu.open(at, list);
      };
      line.append(go, more);
      box.append(line);
    }
    menu.open(at, box);
  }

  async remove(r) {
    if (this.rec?.id === r.id) this.closePlayer();
    await store.save({ dropRecordings: [r.id] }); // its file stays until the next start, so undo finds it
    await this.reload();
    toast('Recording deleted.', 'Undo', async () => { await store.save({ recordings: [r] }); this.reload(); });
  }

  // ---------- recording

  async record() {
    if (this.tape || this.asking) return;
    if (!canRecord()) return toast('This browser cannot record here. Recording needs a current browser and an https address.');
    this.asking = true;
    try {
      if (!prefs.get('recordok', false)) {
        if (!await ask({ title: 'Ask before you record', note: 'Tell everyone who can be heard, and get their yes. Recording people without it can be against the law. In the Philippines, see RA 4200.', yes: ['mic', 'Start recording'] })) return;
        prefs.set('recordok', true);
      }
      this.closePlayer();
      const { book } = this, mic = await openMic();
      if (!book || this.book !== book) return mic.getTracks().forEach((t) => t.stop()); // they left while the browser was asking
      try { this.begin(mic); } catch (e) { // never leave the microphone on
        const t = this.tape;
        mic.getTracks().forEach((k) => k.stop());
        clearInterval(t?.timer);
        clearInterval(t?.waiting);
        t?.sleepy?.();
        t?.release?.();
        this.tape = null;
        this.show();
        throw e;
      }
    } catch (e) {
      toast(e.name === 'NotAllowedError' ? 'Ink Twice may not use the microphone. Allow it in your browser or device settings, then try again.' : e.name === 'NotFoundError' ? 'No microphone was found. Connect one and try again.' : 'The microphone could not be started. Close other apps that use it, then try again.');
    } finally { this.asking = false; }
  }

  begin(mic) {
    const type = soundType(), recorder = new MediaRecorder(mic, { mimeType: type, audioBitsPerSecond: 64000 }), clock = new Clock(), [track] = mic.getTracks();
    const rec = { id: newId('r'), notebookId: this.book.id, fileId: null, type: type.split(';')[0], name: '', started: Date.now(), spans: [] };
    const t = (this.tape = { rec, recorder, clock, mic, n: 0, heard: Date.now(), saving: Promise.resolve() });
    hold(new Promise((ok) => { t.release = ok; }));
    t.sleepy = stayAwake();
    recorder.onpause = () => this.show();
    recorder.ondataavailable = ({ data }) => {
      if (!data.size) return; // Safari sends empty pieces now and then
      const now = Date.now(), gap = clock.running && now - t.heard > SILENT;
      if (!gap) t.heard = now; // after a gap, the recording ends where the sound did
      const so = { ...rec, spans: clock.spans(t.heard) };
      t.saving = t.saving.then(async () => { await keep(so, t.n, await data.arrayBuffer()); t.n++; t.rec = so; }).catch((e) => { t.failed ??= e; });
      if (gap) this.lost();
    };
    recorder.onerror = track.onended = () => this.lost();
    track.onmute = () => { if (clock.running) { t.muted = true; this.pause(); toast('Something else took the microphone. Recording is paused.'); } };
    track.onunmute = () => { if (t.muted) { t.muted = false; this.resume(); toast('Recording again.'); } };
    const wait = new Wait(Date.now());
    t.waiting = setInterval(() => wait.tick(Date.now()), 4);
    recorder.onstart = () => { clearInterval(t.waiting); clock.began(wait.free - EVENT_LAG); };
    clock.start(Date.now()); // sound begins at the call, except that the first recording of a visit may take a second to get going
    recorder.start(PIECE);
    t.timer = setInterval(() => this.tick(), 500);
    this.show();
    toast('Recording. Keep Ink Twice on the screen.');
  }

  tick() {
    const t = this.tape;
    if (!t || t.ended) return;
    if (t.failed) return this.stop(t.failed.name === 'QuotaExceededError' ? 'This device is out of space, so recording stopped. What was recorded before that is saved.' : 'Recording stopped, because it could not be saved. What was recorded before that is kept.');
    if (t.clock.running && Date.now() - t.heard > SILENT) return this.lost();
    const text = clockText(lengthOf(t.clock.spans(Date.now())));
    if ($('#rectime').textContent !== text) $('#rectime').textContent = text;
  }

  pause() {
    const { recorder, clock } = this.tape;
    if (recorder.state !== 'recording') return;
    recorder.pause();
    clock.pause(Date.now());
    this.show();
  }

  resume() {
    const { recorder, mic, clock } = this.tape;
    if (mic.getTracks()[0].muted) return toast('The microphone is still in use somewhere else. End the call or close that app first.');
    if (recorder.state !== 'paused') return;
    clock.start(this.tape.heard = Date.now()); // at the call, as in begin()
    recorder.resume();
    this.show();
  }

  /** The microphone went away. Nobody may notice a red dot going out, so this one asks. */
  async lost() {
    const t = this.tape;
    if (!t || t.ended) return;
    const until = clockText(lengthOf(t.clock.spans(t.heard))), { book } = this;
    await this.stop('');
    while (this.busy()) await new Promise((ok) => setTimeout(ok, 200)); // never under a moving pen
    if (this.book === book && !document.querySelector('dialog[open]')) { if (await ask({ title: 'Recording stopped', note: `The microphone was cut off after ${until}. That happens when the app leaves the screen or a call comes in. What was recorded is saved.`, yes: ['mic', 'Record again'], no: 'Not now' })) this.record(); } else toast('The microphone was cut off, so recording stopped. What was recorded is saved.');
  }

  /** Ends the recording and makes one file of it. say is what to tell, '' for nothing. */
  stop(say = 'Recording saved.') {
    const t = this.tape;
    return (t.ended ??= (async () => {
      clearInterval(t.timer);
      clearInterval(t.waiting);
      t.clock.pause(Math.min(Date.now(), t.heard + SILENT));
      if (t.recorder.state !== 'inactive') await new Promise((ok) => { t.recorder.onstop = ok; setTimeout(ok, 3000); t.recorder.stop(); });
      t.mic.getTracks().forEach((k) => { k.onended = k.onmute = k.onunmute = null; k.stop(); });
      await t.saving;
      t.sleepy();
      try {
        const done = await finish({ ...t.rec, spans: t.clock.spans() });
        if (done) this.changed(); else say &&= 'Nothing was recorded.';
      } catch { say = 'The recording could not be finished for lack of space. Free some room and open the app again. It will carry on from there.'; }
      t.release();
      await this.reload();
      this.tape = null; // only now, so that a second tap on Stop still finds it
      this.show();
      if (say) toast(say);
    })());
  }

  show() {
    const on = !!this.tape, live = !!this.tape?.clock.running;
    $('#rec').hidden = !on;
    $('#soundbtn').hidden = on;
    $('#rec').classList.toggle('paused', !live);
    $('#recsay').textContent = live ? '' : 'Paused';
    $('#recpause').innerHTML = icon(live ? 'pause' : 'mic');
    $('#recpause').ariaLabel = $('#recpause').title = live ? 'Pause recording' : 'Go on recording';
    if (on) this.tick();
  }

  // ---------- playing

  /** Opens the player on a recording, at an offset or at a clock time, and plays. */
  async play(r, offset, clock = null) {
    if (this.tape) return toast('Stop recording first, then play.');
    if (this.rec?.id !== r.id) {
      this.closePlayer();
      const turn = (this.turn = {}), file = await store.getFile(r.fileId).catch(() => null);
      if (this.turn !== turn) return;
      if (!file) return toast('The sound of this recording is missing. Your ink is safe.');
      const a = (this.audio = new Audio()), url = (this.url = URL.createObjectURL(file.bytes));
      const ready = await new Promise((ok) => { a.onloadedmetadata = () => ok(true); a.onerror = () => ok(false); setTimeout(ok, 8000); a.preload = 'auto'; a.src = url; }), known = () => a.duration > 0 && a.duration < Infinity;
      if (ready && !known()) await new Promise((ok) => { a.ondurationchange = () => known() && ok(); setTimeout(ok, 2000); a.currentTime = 1e7; }); // some files do not say how long they are until asked for their end
      if (this.turn !== turn) return URL.revokeObjectURL(url);
      if (!ready) { this.closePlayer(); return toast('This device cannot play that recording. Try it on the device that made it.'); }
      this.spans = fit(r.spans, a.duration * 1000);
      this.rec = r;
      a.playbackRate = a.defaultPlaybackRate = prefs.get('speed', 1);
      a.onplay = a.onpause = a.onended = () => this.face();
      a.onplaying = () => this.follow();
      $('#playat').max = Math.round(lengthOf(this.spans));
      $('#player').hidden = false;
      this.face();
      if (!prefs.get('told', []).includes('sound')) { prefs.set('told', [...prefs.get('told', []), 'sound']); toast('Tap your ink to hear that moment. Pale ink has not been said yet.'); }
    }
    this.seek(clock === null ? offset : Math.max(0, soundAt(this.spans, clock) - LEAD));
    this.start();
  }

  start() {
    if (this.audio.ended) this.seek(0);
    this.audio.play().catch(() => this.face()); // Safari may want a tap on Play itself. The button is there for it
  }

  seek(ms) {
    this.offset = ms;
    this.audio.currentTime = ms / 1000;
    this.face();
    this.moved(null, ms);
  }

  /** While it plays: moves the slider, and lets the ink catch up. Waits while the pen is down. */
  follow() {
    clearInterval(this.beat);
    const { audio } = this;
    this.beat = setInterval(() => {
      if (audio !== this.audio || audio.paused) return clearInterval(this.beat);
      if (audio.seeking || this.busy()) return;
      const from = this.offset;
      this.offset = audio.currentTime * 1000;
      this.face();
      this.moved(from, this.offset);
    }, 100);
  }

  face() {
    const { audio } = this, going = !audio.paused && !audio.ended, at = $('#playat'), total = lengthOf(this.spans), text = `${clockText(this.offset)} of ${clockText(total)}`;
    if ($('#play').dataset.going !== String(going)) { $('#play').dataset.going = going; $('#play').innerHTML = icon(going ? 'pause' : 'play'); $('#play').ariaLabel = $('#play').title = going ? 'Pause' : 'Play'; }
    if (!this.sliding) at.value = this.offset;
    at.style.setProperty('--done', `${total ? (this.offset / total) * 100 : 0}%`);
    if ($('#playtime').textContent !== text) { $('#playtime').textContent = text; at.setAttribute('aria-valuetext', text); }
    $('#speed').textContent = `${audio.playbackRate}×`;
  }

  speedMenu(at) {
    const box = el('div', 'more speeds');
    for (const s of SPEEDS) {
      const b = item('speed', s === 1 ? 'Normal speed' : `${s} times`, () => { prefs.set('speed', s); this.audio.playbackRate = this.audio.defaultPlaybackRate = s; this.face(); });
      b.ariaPressed = this.audio.playbackRate === s;
      box.append(b);
    }
    menu.open(at, box);
  }

  closePlayer() {
    this.turn = null;
    clearInterval(this.beat);
    if (this.audio) { this.audio.onplay = this.audio.onpause = this.audio.onended = this.audio.onerror = null; this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load(); URL.revokeObjectURL(this.url); }
    const was = this.rec;
    this.audio = this.rec = null;
    $('#player').hidden = true;
    if (was) this.moved(null, 0);
  }

  // ---------- ink

  /** Tells the renderer which strokes the sound has not reached. Null when nothing is open. */
  get pale() { return this.rec && ((s) => (soundAt(this.spans, s.t) ?? -1) > this.offset); }

  /** Is any of this ink reached between two moments? */
  reaches(strokes, from, to) { return strokes.some((s) => { const at = soundAt(this.spans, s.t); return at !== null && at > from && at <= to; }); }

  /** Plays what was being said when this was written. False if nothing was being recorded then. */
  hear(stroke) {
    const r = this.rec && soundAt(this.spans, stroke.t) !== null ? this.rec : this.list.find((x) => soundAt(x.spans, stroke.t) !== null);
    if (r) this.play(r, 0, stroke.t);
    return !!r;
  }
}
