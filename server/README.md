# The sync server

Accounts, sync, files and share links. It also serves the app, so that the two share one address. The app works without it.

## Try it on your computer

You need Node 22 or newer and a PostgreSQL database.

    cd server
    npm install
    DATABASE_URL=postgres://you@localhost/inktwice npm start

Open http://localhost:8787 and tap Sign in to sync. No email is sent. The code is printed in the terminal. Files go into `server/.data`.

In PowerShell, set the address first: `$env:DATABASE_URL = 'postgres://you@localhost/inktwice'`.

Another device on the same Wi-Fi cannot sign in this way. Browsers allow what sync needs on https addresses and localhost only.

## Settings

| Name | What it is |
|---|---|
| `DATABASE_URL` | The PostgreSQL database. Tables are made at the first start |
| `ORIGIN` | The address people open, such as `https://notes.example.com` |
| `PORT` | 8787 unless you say otherwise |
| `S3_ENDPOINT`, `S3_REGION`, `S3_KEY`, `S3_SECRET` | File storage that speaks S3. The endpoint is the bucket's own address. Its CORS rules must allow GET and PUT from `ORIGIN`, with the `content-type` header |
| `MAIL_URL`, `MAIL_TOKEN`, `MAIL_FROM` | A mail service that takes a POST with `from`, `to`, `subject` and `text` |
| `SPACE_MB` | Space for each person, 2000 unless you say otherwise |
| `BEHIND_PROXY` | Set to 1 only behind a proxy that adds `x-forwarded-for`. Limits on sign-in go by it |

Away from localhost it refuses to start without https, file storage and a mail service.

## Before other people sign up

Their notes will be on your server, so data privacy law applies. In the Philippines that is RA 10173. Get proper advice first. You will at least need a privacy notice, backups of the database, and a way to answer people who ask about their data.

## Tests

    TEST_DATABASE_URL=postgres://you@localhost/postgres npm test

They make a database with a name of its own and drop it again.
