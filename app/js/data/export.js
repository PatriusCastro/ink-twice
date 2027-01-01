// Writes pages to a PDF. Ink, shapes and paper are vectors made by the same code that
// draws them on screen. PDF pages are copied whole, and typed text is real text too.
import { PdfPath, alphaName, inkTo, objectTo, pageMatrix, pictureTo, textTo, visibleBox } from '../core/pdf-path.js';
import { corners } from '../core/objects.js';
import { fontFor } from '../core/text.js';
import { drawPaper, eachThing, lineStart, textLines } from '../core/render.js';

const MODE = { notes: 'notes', memory: 'memory', both: 'compare' };

/**
 * @param pages records or stubs, in order
 * @param opt.pass 'notes' | 'memory' | 'both'. 'both' looks like Compare.
 * @param opt.load (page) => the full page, with its ink
 * @param opt.getFile (id) => FileRecord
 * @param opt.picture (page) => JPEG bytes of its PDF background, for files that cannot be copied. Null if there is no such file
 * @param opt.drawn (text object, colour) => PNG bytes of it. Only for letters that Helvetica lacks, such as Greek or emoji
 * @returns {{ blob: Blob, pictures: number }} pictures counts pages that had to use one
 */
export async function exportPdf(book, pages, { pass = 'notes', load, getFile, picture, drawn, step = () => {}, signal }) {
  const { PDFDocument, PDFHexString, PDFName } = await import('../../vendor/pdf-lib/pdf-lib.esm.min.js');
  const out = await PDFDocument.create(), mode = MODE[pass], copies = new Map();
  out.setTitle(book.title);
  out.setProducer('Ink Twice');
  out.setCreator('Ink Twice');
  let pictures = 0, done = 0;

  // Opening a source is slow, so each is opened once, when its first page comes up.
  const sources = new Map();
  const copyOf = async ({ fileId, index }) => {
    if (!sources.has(fileId)) {
      const same = loaded.filter((p) => p.background?.fileId === fileId).map((p) => p.background.index);
      const indexes = [...new Set(same)];
      sources.set(fileId, (async () => {
        const src = await PDFDocument.load(await (await getFile(fileId)).bytes.arrayBuffer());
        // Copied together, so that fonts and pictures they share are written once.
        (await out.copyPages(src, indexes)).forEach((p, k) => copies.set(`${fileId}:${indexes[k]}`, p));
        return src;
      })());
    }
    const src = await sources.get(fileId), key = `${fileId}:${index}`, ready = copies.get(key);
    copies.delete(key); // a page used twice needs a second copy, or both would carry both inks
    return ready ?? (await out.copyPages(src, [index]))[0];
  };

  const images = new Map(), fonts = new Map();
  /** A stored picture, put into the PDF once. Null if it is gone or damaged. */
  const imageOf = (id) => {
    if (!images.has(id)) {
      images.set(id, (async () => {
        const file = await getFile(id), bytes = await file.bytes.arrayBuffer();
        return { name: 'InkTwicePicture' + images.size, ref: (await (file.type === 'image/png' ? out.embedPng(bytes) : out.embedJpg(bytes))).ref };
      })().catch(() => null));
    }
    return images.get(id);
  };
  const fontOf = (style) => {
    const as = fontFor(style).pdf?.[style.bold ? 1 : 0];
    if (as && !fonts.has(as)) fonts.set(as, out.embedFont(as).then((font) => ({ name: 'InkTwice' + as.replace('-', ''), font })));
    return as && fonts.get(as);
  };
  const gone = (pen, o, alpha) => { // a pale box, as on screen
    pen.globalAlpha = alpha * 0.3;
    pen.fillStyle = '#8ba0c4';
    pen.beginPath();
    corners(o.frame).forEach(([x, y], i) => (i ? pen.lineTo(x, y) : pen.moveTo(x, y)));
    pen.closePath();
    pen.fill();
  };
  /** Writes anything but ink. Notes what it used in has, for the page's resources. */
  const writeObject = async (pen, o, color, alpha, has) => {
    if (o.type !== 'image' && o.type !== 'text') return objectTo(pen, o, color, alpha);
    if (o.type === 'image') {
      const image = await imageOf(o.fileId);
      if (!image) return gone(pen, o, alpha);
      has.pictures.set(image.name, image.ref);
      return pictureTo(pen, o, image.name, alpha);
    }
    try {
      const { name, font } = await fontOf(o.style);
      const lines = textLines(o).map(({ text }) => ({ hex: font.encodeText(text.replaceAll('\t', ' ')), x: lineStart(o, font.widthOfTextAtSize(text.replaceAll('\t', ' '), o.style.size)) }));
      textTo(pen, o, lines, name, color, alpha);
      has.fonts.set(name, font.ref);
    } catch { // letters that font does not have, or a font that PDF readers do not have
      const { ref } = await out.embedPng(await drawn(o, color)), as = 'InkTwiceText' + ++texts;
      has.pictures.set(as, ref);
      pictureTo(pen, { frame: o.frame, crop: [0, 0, 1, 1] }, as, alpha);
    }
  };

  const loaded = [], links = [], sheets = new Map();
  let texts = 0;
  for (const p of pages) { signal?.throwIfAborted(); loaded.push(await load(p)); }
  for (const page of loaded) {
    signal?.throwIfAborted();
    const pen = new PdfPath();
    let sheet = null, matrix = [1, 0, 0, -1, 0, page.h];
    if (page.background && mode !== 'memory') {
      try {
        sheet = await copyOf(page.background);
        const box = (b) => [b.x, b.y, b.x + b.width, b.y + b.height];
        matrix = pageMatrix(visibleBox(box(sheet.getMediaBox()), box(sheet.getCropBox())), page.background.rotate, page.w, page.h);
        out.addPage(sheet);
      } catch { sheet = null; } // locked against editing, or odd in a way only PDF.js forgives
    }
    if (!sheet) {
      sheet = out.addPage([page.w, page.h]);
      const jpg = page.background && mode !== 'memory' && await picture(page);
      if (jpg) {
        sheet.drawImage(await out.embedJpg(jpg), { x: 0, y: 0, width: page.w, height: page.h });
        pictures++;
      } else drawPaper(pen, page, mode);
    }
    const things = [], has = { pictures: new Map(), fonts: new Map() };
    eachThing(page, { mode }, (...thing) => things.push(thing));
    for (const [s, color, alpha] of things) if (s.type) await writeObject(pen, s, color, alpha, has); else inkTo(pen, s, color, alpha);
    const { node } = sheet, { context } = out, add = (text) => context.register(context.flateStream(text));
    node.normalize();
    for (const a of pen.alphas) node.setExtGState(PDFName.of(alphaName(a)), context.obj({ ca: a, CA: a }));
    for (const [name, ref] of has.pictures) node.setXObject(PDFName.of(name), ref);
    for (const [name, ref] of has.fonts) node.setFontDictionary(PDFName.of(name), ref);
    // The page's own drawing may leave its state changed, so it is fenced off first.
    node.wrapContentStreams(add('q'), add('\nQ'));
    node.addContentStream(add(`\nq 1 J 1 j ${matrix.map((v) => +v.toFixed(5)).join(' ')} cm\n${pen}\nQ`));
    sheets.set(page.id, sheet.ref);
    for (const [o] of things) {
      if (o.type !== 'link') continue;
      const [a, b, c, d, e, f] = matrix, at = [[o.box[0], o.box[1]], [o.box[2], o.box[3]]].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
      links.push({ node, to: o.to, rect: [Math.min(at[0][0], at[1][0]), Math.min(at[0][1], at[1][1]), Math.max(at[0][0], at[1][0]), Math.max(at[0][1], at[1][1])] });
    }
    step(++done, loaded.length);
    await new Promise((ok) => setTimeout(ok)); // lets Cancel be heard
  }
  // Links come last, once every page they may lead to is there. One to a page left out of this PDF stays a drawing.
  for (const { node, to, rect } of links) {
    const go = to.url ? { A: { S: 'URI', URI: PDFHexString.of([...to.url].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')) } } : sheets.has(to.page) && { Dest: [sheets.get(to.page), 'Fit'] };
    if (go) node.addAnnot(out.context.register(out.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], ...go })));
  }
  return { blob: new Blob([await out.save()], { type: 'application/pdf' }), pictures };
}
