# Ink Twice

Handwritten notebooks for iPad that you can hide and write again from memory.

## Try it

You need Node 20 or newer. There is nothing to install.

    npm start

Open the printed address on your computer, or the Wi-Fi address on your iPad. Over Wi-Fi you can write and save, but offline mode needs https.

## Put it on your iPad properly

1. Upload the **`app`** folder to any static host with https, such as Cloudflare Pages, Netlify or GitHub Pages. There is no build command. The folder to publish is `app`.
2. Open the address in Safari on the iPad.
3. Tap Share, then Add to Home Screen, and open it from the new icon.

Do step 3 before writing anything you care about. The Home Screen app keeps its own storage, separate from Safari, and Safari can clear a website's storage after seven days of Safari use without a visit.

If Apple Pencil taps feel dropped, try turning off Scribble in Settings, Apple Pencil.

## Build the next phase

Open this folder in Claude Code and say:

> Read CLAUDE.md, then build Phase 2 from docs/ROADMAP.md. Stop at the end of the phase.

## What is where

    app/            the app, served as it is
      js/core/      ink engine, geometry, camera, documents. Pure and tested.
      js/data/      storage, backup files, sample notebooks
      js/ui/        input, editor, library
    docs/           the spec, written for people and language models
    tests/          npm test
    scripts/        a small local server
