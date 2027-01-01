# Ink Twice: instructions for coding agents

Ink Twice is an original handwriting notebook app for iPad. Phases 1 to 6 are built and working. You are here to build the next phase.

## Read in this order

1. `docs/PRODUCT.md`: what it is, for whom, and what it must never do.
2. `docs/ARCHITECTURE.md`: modules, import rules, decisions already made.
3. `docs/DATA-MODEL.md`: record shapes, invariants, migrations.
4. `docs/INK-ENGINE.md`: before touching anything under `app/js/core`, `input.js` or `editor.js`.
5. `docs/DESIGN.md`: before touching anything a person can see.
6. `docs/ROADMAP.md`: only the section for the phase you were asked to build.
7. `docs/IPAD-TEST.md`: what to ask the human to test by hand.

## Commands

- `npm start` serves `app/` and prints the address to open on an iPad on the same Wi-Fi.
- `npm test` runs the unit tests in Node. It needs no install.
- `server/` is the sync server, with its own `package.json`, tests and README.

There is no build step, and the app has no runtime dependencies. The server has two, see D34. Do not add either without an entry in the decision log in `docs/ARCHITECTURE.md`.

## Rules that are never negotiable

1. **Never lose ink.** Any change to storage ships with a migration, a test that loads the old shape, and a working backup of the old data.
2. **The pen comes first.** Nothing may run between a pen event and the pixels it makes: no layout reads, no storage, no DOM building, no network.
3. **Strokes are immutable.** To change one, make a new stroke with a new id. To change a page, assign a new `strokes` array. Caches and undo depend on this.
4. **`core/` stays pure.** No DOM, no storage, no globals, except that `render.js` may create a canvas. `core/` never imports from `data/` or `ui/`.
5. **Only `platform.js` knows where the app runs.** No other file checks for a device, frame or native shell.
6. **Treat files and server data as hostile.** Validate on the way in. Put text on screen with `textContent`.
7. **Keep our own identity.** Goodnotes is a reference for what people expect a notes app to do. Never copy its name, logo, icons, artwork, templates, stickers, wording or screen layouts.
8. **Bump `VERSION` in `app/sw.js`** on every release and add new files to its `SHELL` list. Otherwise iPads keep running the old app.

## How to work on a phase

1. Restate the phase's goal and its "Not in this phase" list.
2. Write the pure logic and its tests first, then the screen.
3. Check every acceptance line yourself. Say which ones need a real iPad and hand those to the human as a short list.
4. Update the docs you made untrue, in the same change.
5. Stop at the end of the phase. Do not start the next one.

## Writing style

Short sentences, sentence case, no em dashes. Buttons say what they do. Errors say what happened and what to do next.
