// Long jobs with files: one dialog that shows progress, can be cancelled, and
// hands over the result. Import, export and backup all use it.
import { pdfPages } from '../data/files.js';
import { label } from './icons.js';
import { $, toast } from './kit.js';
import { canShareNow, saveFile } from './platform.js';

/**
 * Runs work({ step, signal }) behind the progress dialog. Resolves to its result,
 * or to null if it was cancelled or failed, which the person has then been told.
 */
export async function withProgress(title, work) {
  const d = $('#busy'), bar = $('#busybar'), stop = new AbortController();
  $('#busy h2').textContent = title;
  $('#busynote').textContent = 'Getting ready';
  bar.removeAttribute('value');
  $('#busygo').hidden = true;
  const cancel = $('#busycancel');
  cancel.innerHTML = label('close', 'Cancel');
  cancel.onclick = () => stop.abort();
  d.oncancel = (e) => { e.preventDefault(); stop.abort(); };
  const timer = setTimeout(() => d.showModal(), 250); // quick jobs never flash a dialog
  const step = (n, of) => { bar.max = of; bar.value = n; $('#busynote').textContent = `Page ${n} of ${of}`; };
  try {
    const out = await Promise.race([work({ step, signal: stop.signal }), new Promise((_, no) => { stop.signal.onabort = () => no(stop.signal.reason); })]);
    return out;
  } catch (e) {
    if (!stop.signal.aborted) { console.error(e); toast(e.message); }
    return null;
  } finally {
    clearTimeout(timer);
    d.close();
  }
}

/** Saves a file. After a long job the browser wants a fresh tap before it will share, so this asks for one. */
export async function handOver(name, blob, title, note) {
  const safe = name.replace(/[\\/:*?"<>|]/g, ' ');
  if (!canShareNow()) {
    const d = $('#busy'), go = $('#busygo'), cancel = $('#busycancel');
    $('#busy h2').textContent = title;
    $('#busynote').textContent = note;
    $('#busybar').value = $('#busybar').max = 1;
    go.innerHTML = label('save', 'Save file');
    go.hidden = false;
    d.showModal();
    go.focus();
    const yes = await new Promise((ok) => { go.onclick = () => ok(true); cancel.onclick = () => ok(false); d.oncancel = () => ok(false); });
    d.close();
    if (!yes) return false;
  }
  try { await saveFile(safe, blob, blob.type); return true; } catch (e) { if (e?.name !== 'AbortError') toast('The file was not saved. Try again.'); return false; }
}

/** What to say when a PDF was read but could not be kept. Safari's private browsing refuses to store files. */
export const unsaved = (e, name) => (e?.name === 'QuotaExceededError' ? `There is no room on this device for ${name}. Free some space and try again.`
  : /blob/i.test(e?.message) ? 'Private browsing cannot keep files. Open Ink Twice in a normal tab and add it there.' : `${name} could not be saved. Try again.`);

export const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

/** Reads a chosen PDF for a notebook. Resolves to { file, pages } or null. */
export const takePdf = (f, notebookId) => withProgress(`Importing ${f.name}`, (job) => pdfPages(f, f.name, notebookId, job));
