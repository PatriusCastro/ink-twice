// Where files live. Devices send and fetch them straight from here, with addresses that
// stop working after a minute or so. Two kinds: any S3-compatible bucket, and a folder for development.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

const hmac = (key, text, as) => createHmac('sha256', key).update(text).digest(as);
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/** A signed address for one request on one object: AWS Signature Version 4, in the query. headers must then be sent exactly as given. */
export function presign({ method, url, region, accessKey, secretKey, seconds, headers = {}, query = {}, now = new Date() }) {
  const at = now.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = at.slice(0, 8), scope = `${day}/${region}/s3/aws4_request`, u = new URL(url), all = { ...headers, host: u.host };
  const names = Object.keys(all).map((n) => n.toLowerCase()).sort(), value = Object.fromEntries(Object.entries(all).map(([n, v]) => [n.toLowerCase(), String(v).trim()]));
  const q = Object.entries({ ...query, 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${accessKey}/${scope}`, 'X-Amz-Date': at, 'X-Amz-Expires': seconds, 'X-Amz-SignedHeaders': names.join(';') }).map(([k, v]) => `${enc(k)}=${enc(v)}`).sort().join('&');
  const ask = [method, u.pathname, q, ...names.map((n) => `${n}:${value[n]}`), '', names.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
  const key = ['s3', 'aws4_request'].reduce((k, s) => hmac(k, s), hmac(hmac('AWS4' + secretKey, day), region));
  return `${u.origin}${u.pathname}?${q}&X-Amz-Signature=${hmac(key, ['AWS4-HMAC-SHA256', at, scope, createHash('sha256').update(ask).digest('hex')].join('\n'), 'hex')}`;
}

/** endpoint is the bucket's own address, such as https://bucket.s3.eu-central-1.amazonaws.com. */
export class Bucket {
  constructor({ endpoint, region, accessKey, secretKey }) { Object.assign(this, { endpoint: endpoint.replace(/\/$/, ''), region, accessKey, secretKey }); }
  get origin() { return new URL(this.endpoint).origin; }
  sign(method, key, seconds, more) { const { region, accessKey, secretKey } = this; return presign({ method, url: `${this.endpoint}/${key}`, region, accessKey, secretKey, seconds, ...more }); }
  /** Length and type are signed too, so nothing larger or other can be sent than was agreed. */
  put(key, { bytes, type }) { return { url: this.sign('PUT', key, 600, { headers: { 'content-type': type, 'content-length': bytes } }), headers: { 'content-type': type } }; }
  get(key, type) { return this.sign('GET', key, 60, { query: { 'response-content-type': type } }); }
  async size(key) { const r = await fetch(this.sign('HEAD', key, 60), { method: 'HEAD' }); return r.ok ? +r.headers.get('content-length') : null; }
  async remove(key) { const r = await fetch(this.sign('DELETE', key, 60), { method: 'DELETE' }); if (!r.ok && r.status !== 404) throw new Error('storage said ' + r.status); }
}

/** A folder that behaves like a bucket, served by the app itself under /files/. For development and tests. */
export class Folder {
  constructor(root, secret, origin = '') { Object.assign(this, { root, secret, base: origin + '/files/' }); this.origin = origin; }
  sign(method, key, seconds, extra = '') { const end = Date.now() + seconds * 1000; return `${this.base}${key}?${new URLSearchParams({ end, extra, sig: hmac(this.secret, [method, key, end, extra].join('\n'), 'hex') })}`; }
  put(key, { bytes, type }) { return { url: this.sign('PUT', key, 600, String(bytes)), headers: { 'content-type': type } }; }
  get(key, type) { return this.sign('GET', key, 60, type); }
  size(key) { return stat(join(this.root, key)).then((s) => s.size, () => null); }
  remove(key) { return rm(join(this.root, key), { force: true }); }
  async serve(req, res, url) {
    const key = url.pathname.slice('/files/'.length), q = url.searchParams, want = Buffer.from(hmac(this.secret, [req.method, key, q.get('end'), q.get('extra')].join('\n'), 'hex')), got = Buffer.from(q.get('sig') ?? '');
    if (got.length !== want.length || !timingSafeEqual(got, want) || +q.get('end') < Date.now()) return res.writeHead(403).end();
    const path = join(this.root, key); // safe: the signature covers it, and only this server signs
    if (req.method === 'PUT') {
      if (req.headers['content-length'] !== q.get('extra')) return res.writeHead(403).end();
      await mkdir(dirname(path), { recursive: true });
      await pipeline(req, createWriteStream(path));
      return res.writeHead(200).end();
    }
    const size = await this.size(key);
    if (size === null) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': q.get('extra'), 'content-length': size, 'x-content-type-options': 'nosniff' });
    await pipeline(createReadStream(path), res);
  }
}
