// Breaks typed text into lines. The screen, the covers and the PDF all use this
// one function, and it follows the rules browsers use in the box you type in
// (see #typing in styles.css), so a line does not move when you stop typing.
export const LINE = 1.25; // line height, in font sizes
/**
 * The fonts to type in. css names look-alikes with the same letter widths, one for every system, so a line
 * breaks at the same place everywhere. pdf is what every PDF reader has of it, regular and bold. base is
 * from the top of a line to its baseline, in font sizes. hand ships with the app, in vendor/kalam.
 */
export const FONTS = {
  sans: { css: 'Arial, "Liberation Sans", Helvetica, sans-serif', pdf: ['Helvetica', 'Helvetica-Bold'], base: 0.9715 },
  serif: { css: '"Times New Roman", "Liberation Serif", Times, serif', pdf: ['Times-Roman', 'Times-Bold'], base: 0.9625 },
  mono: { css: '"Courier New", "Liberation Mono", Courier, monospace', pdf: ['Courier', 'Courier-Bold'], base: 0.8915 },
  hand: { css: '"Ink Twice Hand", Arial, "Liberation Sans", Helvetica, sans-serif', base: 0.891 },
};
/** The font of a text style. Text from before there was a choice has none, and is sans. */
export const fontFor = (style) => FONTS[style.font] ?? FONTS.sans;

const pieces = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter() : null;
const letters = (s) => (pieces ? Array.from(pieces.segment(s), (x) => x.segment) : Array.from(s));

const SPACE = /^\s/, DIGIT = /^\d/, WORDY = /^[\p{L}\p{N}]/u;
const WIDE = /^[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uff60]/u; // these may break anywhere, except for:
const NEVER_FIRST = /^[\p{Pe}\p{Pf}!?,.:;/%、。，．！？：；…‥・ーぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ々]/u;
const NEVER_LAST = /^[\p{Ps}\p{Pi}]/u;

/** May a line end between letters b and c? a is the one before b. */
function mayBreak(a, b, c) {
  if (SPACE.test(c)) return false; // spaces stay with the word before them
  if (SPACE.test(b)) return true;
  if (b === '-' || b === '‐') return DIGIT.test(c) ? WORDY.test(a) : !SPACE.test(a) && a !== '' && c !== b; // not inside a minus number
  if (b === '–' || b === '—' || (c === '—' && b !== '—')) return true;
  if (b === '?') return WORDY.test(c);
  return !/^[\x00-\x7f]$/.test(b + c) && (WIDE.test(b) || WIDE.test(c)) && !NEVER_LAST.test(b) && !NEVER_FIRST.test(c);
}

/** Pieces of a paragraph that stay whole, each with the spaces after it. */
function wordsOf(para) {
  const all = letters(para), out = [];
  let word = '';
  all.forEach((c, i) => {
    if (word && mayBreak(all[i - 2] ?? '', all[i - 1], c)) { out.push(word); word = ''; }
    word += c;
  });
  return word ? [...out, word] : out;
}

/**
 * A word too long for a line starts a new one and is then cut wherever it must be.
 * Spaces at a break hang past the edge. measure(text) gives a width in the unit of width.
 */
export function breakLines(text, width, measure) {
  const out = [], fits = (s) => measure(s.trimEnd()) <= width + 0.02;
  for (const para of text.split('\n')) {
    let line = '';
    for (let word of wordsOf(para)) {
      if (fits(line + word)) { line += word; continue; }
      if (line) { out.push(line); line = ''; }
      while (!fits(word)) {
        const all = letters(word);
        let n = 1;
        while (n < all.length && fits(all.slice(0, n + 1).join(''))) n++;
        if (n >= all.length) break; // one letter wider than the box still has to go somewhere
        out.push(all.slice(0, n).join(''));
        word = all.slice(n).join('');
      }
      line = word;
    }
    out.push(line);
  }
  return out.map((s) => s.trimEnd());
}
