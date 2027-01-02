# Ink Twice

Handwritten notebooks for iPad that you can hide and write again from memory.

## Try it

You need Node 20 or newer. There is nothing to install.

    npm start

Open the printed address on your computer, or the Wi-Fi address on your iPad. Over Wi-Fi you can write and save, but offline mode needs https.

To bring in a PDF, tap Import a PDF, or drop files on the shelf from a computer. To send one out, open More in a notebook and choose Export as PDF.

When a new version is ready the app says so. Tap Update now, or close the app fully and open it again.

To draw a clean shape, hold the pen still at the end of it, or use Shapes in the tray. To add a picture, use the picture button in the tray, drop one on a page, or copy it anywhere and tap Paste.

To find something, type in the search field on the shelf. It looks in names, tags, typed text and PDFs, and forgives a wrong letter. It cannot read handwriting yet. To file a notebook, drag it onto a folder, or use its More button. Deleted notebooks wait in the bin for 30 days.

To mark a page, tap the ribbon in the top bar. To link something, pick it up with the lasso and tap Link.

To install it as an app, use Install app on the shelf in Chrome or Edge, or see below for an iPad. It needs https, or localhost.

To have the same notebooks on every device, run the sync server in `server/`, which has its own README. Then tap Sign in to sync on the shelf. Under Your account you can see your devices, turn off share links, export everything or delete the account. To share a notebook, choose Share a link in its More menu.

To record, tap the microphone in the top bar, then Record. Keep the app on the screen. Afterwards, tap the microphone again to play it, and tap your ink to hear what was being said. Recording needs https, or localhost on a computer, so it does not work over the plain Wi-Fi address. Ask people before you record them.

## Put it on your iPad properly

1. Upload the **`app`** folder to any static host with https, such as Cloudflare Pages, Netlify or GitHub Pages. There is no build command. The folder to publish is `app`.
2. Open the address in Safari on the iPad.
3. Tap Share, then Add to Home Screen, and open it from the new icon.

Do step 3 before writing anything you care about. The Home Screen app keeps its own storage, separate from Safari, and Safari can clear a website's storage after seven days of Safari use without a visit.

If Apple Pencil taps feel dropped, try turning off Scribble in Settings, Apple Pencil.

## Build the next phase

Open this folder in Claude Code and say:

> Read CLAUDE.md, then build Phase 7 from docs/ROADMAP.md. Stop at the end of the phase.

## What is where

    app/            the app, served as it is
      js/core/      ink engine, geometry, camera, documents. Pure and tested.
      js/data/      storage, PDFs, pictures and sound in and out, backup files, sample notebooks
      js/ui/        input, editor, library
      vendor/       PDF.js, pdf-lib and the Gabarito and Kalam fonts, unchanged, with their licences
    docs/           the spec, written for people and language models
    server/         the sync server, which is optional
    tests/          npm test
    scripts/        a small local server
