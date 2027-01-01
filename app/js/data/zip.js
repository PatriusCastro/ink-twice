// Just enough zip for backups. Writes files uncompressed, because PDFs already
// are, and as a Blob of slices, so a large backup never sits in memory. Reads
// those, and the deflated ones a computer makes when someone zips the folder again.
const LIMIT = 0xffffffff; // past 4 GB a zip needs a different format

const table = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
async function crc32(blob) {
  let c = -1;
  for (let at = 0; at < blob.size; at += 1 << 22) {
    for (const b of new Uint8Array(await blob.slice(at, at + (1 << 22)).arrayBuffer())) c = table[(c ^ b) & 255] ^ (c >>> 8);
  }
  return ~c >>> 0;
}

/** Packs fields into bytes. Each is [value, size in bytes], little end first. */
function pack(fields) {
  const v = new DataView(new ArrayBuffer(fields.reduce((n, f) => n + f[1], 0)));
  let at = 0;
  for (const [value, size] of fields) { if (size === 2) v.setUint16(at, value, true); else v.setUint32(at, value, true); at += size; }
  return v.buffer;
}

/** @param {{name: string, blob: Blob}[]} entries */
export async function zip(entries) {
  const parts = [], index = [];
  let at = 0, size = 0;
  for (const { name, blob } of entries) {
    const title = new TextEncoder().encode(name), crc = await crc32(blob);
    // needs version 2.0, UTF-8 name, stored, 1 January 1980
    const shared = [[20, 2], [0x800, 2], [0, 2], [0, 2], [33, 2], [crc, 4], [blob.size, 4], [blob.size, 4], [title.length, 2], [0, 2]];
    index.push(pack([[0x02014b50, 4], [20, 2], ...shared, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]]), title);
    size += 46 + title.length;
    parts.push(pack([[0x04034b50, 4], ...shared]), title, blob);
    at += 30 + title.length + blob.size;
    if (at > LIMIT || entries.length > 0xfffe) throw new Error('This is too much for one backup. Back up notebooks one at a time.');
  }
  return new Blob([...parts, ...index, pack([[0x06054b50, 4], [0, 2], [0, 2], [entries.length, 2], [entries.length, 2], [size, 4], [at, 4], [0, 2]])], { type: 'application/zip' });
}

const DAMAGED = 'This backup is damaged. Try another copy of it.';

/** Opens a zip as untrusted input. Resolves to a function that reads one file by name, or null if it is not there. */
export async function unzip(blob) {
  const tail = new DataView(await blob.slice(-65557).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error(DAMAGED);
  const from = tail.getUint32(end + 16, true), dir = new DataView(await blob.slice(from, from + tail.getUint32(end + 12, true)).arrayBuffer());
  const found = new Map();
  for (let at = 0; at + 46 <= dir.byteLength && dir.getUint32(at, true) === 0x02014b50;) {
    const n = dir.getUint16(at + 28, true);
    if (at + 46 + n > dir.byteLength) throw new Error(DAMAGED);
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, at + 46, n));
    found.set(name, { method: dir.getUint16(at + 10, true), crc: dir.getUint32(at + 16, true), packed: dir.getUint32(at + 20, true), size: dir.getUint32(at + 24, true), at: dir.getUint32(at + 42, true) });
    at += 46 + n + dir.getUint16(at + 30, true) + dir.getUint16(at + 32, true);
  }
  return async (name) => {
    const f = found.get(name);
    if (!f) return null;
    const head = new DataView(await blob.slice(f.at, f.at + 30).arrayBuffer());
    if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw new Error(DAMAGED);
    const start = f.at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    let body = blob.slice(start, start + f.packed);
    if (f.method === 8) body = await new Response(body.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob().catch(() => { throw new Error(DAMAGED); });
    if (body.size !== f.size || await crc32(body) !== f.crc) throw new Error(DAMAGED);
    return body;
  };
}
