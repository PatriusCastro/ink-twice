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

let worker = null;
/** onUpdate() runs when a new version has been downloaded and waits to be used. It may run again for a newer one. */
export function registerWorker(onUpdate = () => {}) {
  if (framed || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('sw.js').then((r) => {
    worker = r;
    const look = () => { if (r.waiting && navigator.serviceWorker.controller) onUpdate(); };
    const follow = () => r.installing?.addEventListener('statechange', look);
    r.addEventListener('updatefound', follow);
    follow();
    look();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) r.update().catch(() => {}); }); // an iPad keeps the app open for days
  }).catch(() => {});
}
/** Puts the waiting version to use. Resolves to 'done', when the page must reload at once, to 'others' if the app is open somewhere else too, or to 'late'. */
export const useUpdate = () => new Promise((ok) => {
  if (!worker?.waiting) return ok('done'); // it is in use already
  navigator.serviceWorker.addEventListener('controllerchange', () => ok('done'), { once: true });
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data === 'others') ok('others'); });
  setTimeout(ok, 10000, 'late');
  worker.waiting.postMessage('update');
});

/** What to call this device in a list of devices. */
export function deviceName() {
  const a = navigator.userAgent, touch = navigator.maxTouchPoints > 1;
  const kind = /iPhone/.test(a) ? 'iPhone' : /iPad/.test(a) || (/Macintosh/.test(a) && touch) ? 'iPad' : /Android/.test(a) ? 'Android device' : /Macintosh/.test(a) ? 'Mac' : /Windows/.test(a) ? 'Windows computer' : /CrOS/.test(a) ? 'Chromebook' : 'Computer';
  return `${kind}, ${/Edg\//.test(a) ? 'Edge' : /Firefox\//.test(a) ? 'Firefox' : /Chrome\//.test(a) ? 'Chrome' : installed() ? 'Home Screen' : 'Safari'}`;
}
/** True when opened from its own icon. */
export const installed = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
/** Sync needs hashing and locks, which browsers give to https addresses and localhost only. */
export const canSync = !framed && window.isSecureContext && !!navigator.locks;
export const copyText = (text) => navigator.clipboard.writeText(text);

let offer = null;
/** Chrome, Edge and Android let the page offer to install it. fn(install) runs when they do, and fn(null) once it is done. iPads have only the Share menu. */
export function onInstallable(fn) {
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; fn(() => offer.prompt()); });
  addEventListener('appinstalled', () => fn(null));
}

const memory = {};
export const prefs = {
  get(k, d) { try { const v = localStorage.getItem('inktwice.' + k); return v === null ? memory[k] ?? d : JSON.parse(v); } catch { return memory[k] ?? d; } },
  set(k, v) { memory[k] = v; try { localStorage.setItem('inktwice.' + k, JSON.stringify(v)); } catch { /* keep it for this visit */ } },
};
