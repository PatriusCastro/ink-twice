// The only file that knows where the app is running: plain site, Home Screen
// app, or a hosted preview frame. Phase 9 adds the native shell here.
let host = null;
export const framed = (() => { try { return window.top !== window.self; } catch { return true; } })();
if (framed) window.claude?.use?.('downloads').then((d) => { host = d; }, () => {});

export async function saveFile(name, data, type) {
  if (host) return host.save({ filename: name, data });
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const file = new File([blob], name, { type: blob.type });
  // iPad: the share sheet offers Save to Files, AirDrop and other apps.
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') throw e; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

/** Opens a web page outside the app. url must have passed webAddress() in core/model.js. */
export const openWeb = (url) => window.open(url, '_blank', 'noopener,noreferrer');

/** MP4 first: every iPad can play it. Older Firefox and Chrome only make WebM. */
export const soundType = () => ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((t) => globalThis.MediaRecorder?.isTypeSupported(t));
export const canRecord = () => !!navigator.mediaDevices?.getUserMedia && !!soundType();
/** The microphone as it hears the room. Call tuning is off: it treats a voice far away as noise. */
export const openMic = () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 } });

/** Keeps the screen on, where the browser can. Returns what lets it sleep again. */
export function stayAwake() {
  let lock = null, over = false;
  const ask = () => { if (!document.hidden && !over) navigator.wakeLock?.request('screen').then((l) => { if (over) l.release(); else lock = l; }, () => {}); };
  ask();
  document.addEventListener('visibilitychange', ask); // leaving the screen always ends the lock
  return () => { over = true; document.removeEventListener('visibilitychange', ask); lock?.release().catch(() => {}); };
}

/** Sharing a file needs a recent tap. Plain downloads do not. */
export const canShareNow = () => !!host || !matchMedia('(pointer: coarse)').matches || (navigator.userActivation?.isActive ?? true);

export function registerWorker() {
  if (framed || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

const memory = {};
export const prefs = {
  get(k, d) { try { const v = localStorage.getItem('inktwice.' + k); return v === null ? memory[k] ?? d : JSON.parse(v); } catch { return memory[k] ?? d; } },
  set(k, v) { memory[k] = v; try { localStorage.setItem('inktwice.' + k, JSON.stringify(v)); } catch { /* keep it for this visit */ } },
};
