// Starts the server from its settings. See README.md in this folder.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createApp, expire } from './app.js';
import { Bucket, Folder } from './storage.js';

const { DATABASE_URL, ORIGIN = 'http://localhost:8787', PORT = 8787, SPACE_MB = 2000, BEHIND_PROXY, S3_ENDPOINT, S3_REGION = 'auto', S3_KEY, S3_SECRET, MAIL_URL, MAIL_TOKEN, MAIL_FROM } = process.env;
if (!DATABASE_URL) throw new Error('Set DATABASE_URL to a PostgreSQL database. See server/README.md.');
const local = new URL(ORIGIN).hostname === 'localhost';
if (!local && !(S3_ENDPOINT && MAIL_URL && ORIGIN.startsWith('https:'))) throw new Error('Away from localhost the server needs https, file storage (S3_ENDPOINT) and a mail service (MAIL_URL).');

const db = new pg.Pool({ connectionString: DATABASE_URL, max: 10 });
db.on('error', console.error); // a dropped idle connection must not stop the server
await db.query(await readFile(new URL('schema.sql', import.meta.url), 'utf8'));
const files = S3_ENDPOINT ? new Bucket({ endpoint: S3_ENDPOINT, region: S3_REGION, accessKey: S3_KEY, secretKey: S3_SECRET }) : new Folder(fileURLToPath(new URL('.data', import.meta.url)), randomBytes(32).toString('hex'), ORIGIN);
/** Most mail services take a POST with these four fields. Without one, on localhost, the message is printed. */
async function mail(to, subject, text) {
  if (!MAIL_URL) return console.log(`\nTo: ${to}\nSubject: ${subject}\n\n${text}\n`);
  const r = await fetch(MAIL_URL, { method: 'POST', headers: { authorization: `Bearer ${MAIL_TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ from: MAIL_FROM, to, subject, text }) });
  if (!r.ok) throw new Error(`The mail service said ${r.status}`);
}
const app = createApp({ db, files, mail, origin: ORIGIN, appDir: fileURLToPath(new URL('../app', import.meta.url)), space: SPACE_MB * 1e6, proxy: !!BEHIND_PROXY });
setInterval(() => expire(db).catch(console.error), 36e5).unref();
createServer(app).listen(PORT, () => console.log(`Ink Twice with sync: ${ORIGIN}`));
