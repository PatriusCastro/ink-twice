// Finding words. Loose on purpose: people search for what they meant to write.
// Case and accents never matter, and a word of five letters or more may have one wrong.
const WORD = /[\p{L}\p{N}\p{M}]+/gu;
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u; // no gaps between words, so a match may start anywhere

export const fold = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
export const wordsIn = (s) => fold(s).match(WORD) ?? [];

/** One letter wrong, missing, extra, or two swapped. */
function oneOff(q, w) {
  if (Math.abs(q.length - w.length) > 1) return false;
  let i = 0;
  while (i < q.length && q[i] === w[i]) i++;
  const rest = q.slice(i), left = w.slice(i);
  return rest.slice(1) === left.slice(1) || rest.slice(1) === left || rest === left.slice(1)
    || (rest[0] === left[1] && rest[1] === left[0] && rest.slice(2) === left.slice(2));
}

/** How well a word on a page answers a word asked for: 4 the same, 3 starts with it, 2 holds it, 1 one letter off, 0 no. */
export function score(q, w) {
  if (w === q) return 4;
  if (w.startsWith(q)) return 3;
  if ((q.length > 2 || UNSPACED.test(q)) && w.includes(q)) return 2;
  return q.length > 4 && !/\d/.test(q) && oneOff(q, w) ? 1 : 0; // a number with one digit wrong is another number
}

const asked = (query) => [...new Set(wordsIn(query))].slice(0, 12);

/** Every word, and where it is. Notebooks and pages are both entries, and a page knows its notebook. */
export class Index {
  constructor() { this.entries = []; this.posts = new Map(); }

  /** entry is { book } for a notebook or { book, pageId, i } for a page. Add each notebook before its pages. Returns its number. */
  add(entry) {
    if (!entry.pageId) this.last = this.entries.length;
    this.entries.push({ ...entry, home: this.last });
    return this.entries.length - 1;
  }

  /** Words of one entry. May be called again for the same entry with more of them. */
  put(n, words) {
    for (const w of new Set(words)) {
      const list = this.posts.get(w);
      if (!list) this.posts.set(w, [n]); else if (list.at(-1) !== n) list.push(n);
    }
  }

  /**
   * Entries that answer every word of the query, best first. A page may leave some of
   * the words to its notebook's name, so "biology heart" finds the heart page in Biology.
   */
  find(query) {
    const words = asked(query);
    if (!words.length) return { books: [], pages: [] };
    const best = words.map((q) => {
      const got = new Uint8Array(this.entries.length);
      for (const [w, list] of this.posts) { const s = score(q, w); if (s) for (const n of list) if (got[n] < s) got[n] = s; }
      return got;
    });
    const books = [], pages = [];
    this.entries.forEach((e, n) => {
      let sum = 0, own = false;
      for (const got of best) {
        if (got[n]) own = true;
        const s = got[n] || got[e.home];
        if (!s) return;
        sum += s;
      }
      if (own) (e.pageId ? pages : books).push({ ...e, sum });
    });
    const order = (a, b) => b.sum - a.sum || b.book.updated - a.book.updated || a.i - b.i;
    return { books: books.sort(order), pages: pages.sort(order) };
  }
}

/** Puts a page's pieces of text together, and remembers which letters came from which. */
function join(runs) {
  let text = '';
  const spans = [];
  runs.forEach((r, k) => {
    const was = runs[k - 1]?.box, b = r.box;
    // PDFs cut words wherever letters were nudged, so pieces that touch on one line are one word.
    const touching = was && b && Math.min(was[3], b[3]) - Math.max(was[1], b[1]) > (b[3] - b[1]) * 0.5 && Math.abs(b[0] - was[2]) < (b[3] - b[1]) * 0.12;
    if (k && !touching) text += ' ';
    spans.push({ from: text.length, to: text.length + r.text.length, box: b });
    text += r.text;
  });
  return { text, spans };
}

/** About how wide some letters are in most typefaces. Close enough to mark a word. */
const wide = (s) => { let n = 0; for (const c of s) n += /[ijl|!.,:;'()[\] ftrI]/.test(c) ? 0.55 : /[mwMW@%]/.test(c) ? 1.5 : /[A-Z]/.test(c) ? 1.25 : 1; return n; };
/** Where letters a to b of the whole text sit in one piece of it. */
const part = (text, { from, to, box: [x0, y0, x1, y1] }, a, b) => {
  const n = wide(text.slice(from, to)) || 1, at = (v) => wide(text.slice(from, Math.min(Math.max(v, from), to))) / n;
  return x1 - x0 >= y1 - y0 ? [x0 + (x1 - x0) * at(a), y0, x0 + (x1 - x0) * at(b), y1] : [x0, y0, x1, y1]; // turned text is marked whole
};

/** The words of a page's pieces, for the index. */
export const wordsOf = (runs) => wordsIn(join(runs).text);

/**
 * Finds the query on one page. groups is [{ runs: [{ text, box }], layer }], where box may be null.
 * Returns boxes to mark, the layer they are on, and a few words of what is around the first.
 */
export function locate(groups, query) {
  const words = asked(query), hits = [], top = words.map(() => 0);
  for (const { runs, layer } of groups) {
    const { text, spans } = join(runs);
    for (const m of text.matchAll(WORD)) {
      const w = fold(m[0]);
      words.forEach((q, k) => {
        const s = score(q, w);
        if (!s) return;
        top[k] = Math.max(top[k], s);
        hits.push({ k, s, layer, text, a: m.index, b: m.index + m[0].length, boxes: spans.filter((p) => p.box && p.from < m.index + m[0].length && p.to > m.index).map((p) => part(text, p, m.index, m.index + m[0].length)) });
      });
    }
  }
  const good = hits.filter((h) => h.s === top[h.k]), first = good.find((h) => h.boxes.length) ?? good[0];
  if (!first) return { boxes: [], layer: 0, snippet: ['', '', ''] };
  const { text, a, b } = first, from = a < 40 ? 0 : text.indexOf(' ', a - 40) + 1;
  return {
    boxes: [...first.boxes, ...good.filter((h) => h !== first && h.layer === first.layer).flatMap((h) => h.boxes)].slice(0, 60), layer: first.layer,
    snippet: [(from ? '… ' : '') + text.slice(Math.min(from, a), a), text.slice(a, b), text.slice(b, b + 90)],
  };
}
