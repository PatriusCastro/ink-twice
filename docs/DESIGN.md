# Design

## Idea

A pencil case. Picture covers on the shelf, pens you pull out of a tray, and tabs stuck to the paper. It is bright and friendly, and the page stays clear: no tool sits on top of it.

- The pen in use slides out of the tray. Its collar shows its ink.
- The open tab has the colour of its paper, so tab and sheet read as one piece.
- From memory turns the sheet and the whole desk pink. You always know which pass you are on.

- A folder is a zipped pouch, with its notebooks' colours peeking out.
- A bookmark is a rose ribbon.

It replaced the carbon copy pad look in January 2027. The paper tones Canary and Night, and the ink names, come from that first look.

## Tokens

They live at the top of `styles.css`. Each has a day and a night value, and night follows the device.

| Name | Day | Night | Use |
|---|---|---|---|
| ground | `#d3e7fb` | `#0f1d36` | The shelf |
| desk | `#c3dafb` | `#14284b` | Behind the paper |
| blush | `#ffc4d8` | `#4b1d35` | Behind the paper in From memory |
| card | `#ffffff` | `#213557` | Buttons, menus, dialogs, the pager |
| tint | `#e6eefa` | `#2f4670` | Quiet buttons and choices on a card |
| ink | `#13243f` | `#eaf2fd` | Text |
| act | `#13243f` | `#eaf2fd` | The main button, the chosen option, toasts |
| tray | `#13243f` | `#0a1529` | The pen tray |
| hot | `#d4145a` | `#ff7aa8` | Focus and the chosen swatch. Second-pass ink in Compare is always `#d4145a` |
| memory sheet | `#ffe9f1` | same | Paper in From memory. Also in `render.js`, keep both the same |

**A screen colour of your own.** It replaces ground and desk, and is kept on the device, not synced. `screenColours()` in `core/colour.js` picks the day or night values that suit it, makes words stronger where they need it, and gives buttons its hue on a dark one. All words keep a contrast of 4.5 to 1, and a test checks that. From memory keeps its blush, so that you can tell where you are.

**Covers.** Seven colours and twelve pictures. Each colour sets `--cover`, `--on` (text), `--main`, `--tint` and `--pop`, and the pictures in `art.js` use only those, so every picture works on every colour. "First page" shows the notebook's own page. PDFs and notebooks from before the covers use it.

**Type.** Gabarito for everything, 400 to 800, with system fallbacks. 17 px for reading, never under 14 px.

**Shape.** Buttons 14 px, menus 18 px, dialogs 24 px. Covers are 8 px at the spine and 20 px at the open side. Only things that float have a shadow, and it is soft. No outlines round cards. No blur, and no gradients but the colour wheel's.

## Layout

- The tray is at the left edge, or the right by choice, so the writing hand does not cover it. Its barrels carry their names on wide screens and only the tips show on narrow ones. On phones it lies along the bottom and the pens stand up.
- Open notebooks are tabs across the top, each with the colour of its cover. The one you are in runs into the bar below. Closing a tab never touches the notebook. A phone shows them from the second notebook on. Plus lists the latest notebooks that are not open.
- The three views are tabs on the paper because they are the product's main idea. Paper starts right under them.
- On screens 1080 px wide or more, the hint and the pager sit beside the paper, and the page is sized to leave them room. Below that the hint is a strip in the sheet's colour. `resize()` in `editor.js` holds the same numbers as `styles.css`.
- New notebook is the first tile on the shelf, then folders, then notebooks. Backups and the bin are last.
- Search sits over the shelf and stays there. Under it, one row of chips: Favourites and each tag. Chips add up, and reach into every folder. There is no row until there is a star or a tag.
- A result shows the place on the page, with the words marked yellow in a rose line. The page opens with the same mark, which goes at the next touch.
- The pen's menu starts with a line drawn by the real pen, and it changes as you move a slider. Each font button is written in its own font.
- While recording, a red counter with Pause and Stop takes the microphone's place in the top bar. Paused, it turns dark and says "Paused". On narrow iPads the tabs give up their words to make room. On phones it floats under the tabs.
- The player floats at the bottom, clear of the tray and the pager. Ink the sound has not reached is pale. It darkens in place, and nothing moves.
- The panel has two tabs, Pages and Outline. Headings step in by level. The one you are in is tinted.
- Pens are drawn as pens. The other tools, lasso, text, shapes, tape, laser, picture, paste and ruler, are a small grid of icons under them.
- What is picked up has a dashed rose frame: a corner knob for size, a knob below to turn, and for text a side grip for width. Its menu floats beside it and never covers it.
- Each new tool explains itself once, in one message, the first time it is chosen.
- Tap the lasso again to choose what it picks up: any mix of kinds, or Only one. A yellow dot on the lasso says that it leaves something alone. If a loop holds only such things, a message says so and offers to pick them up.
- Tap a tool to choose it. Tap it again for all its colours and its width.
- When a new version has been downloaded, the shelf shows a line with Update now. In a notebook it is one message, after the stroke in hand, and then an item at the top of the More menu. It is never forced.
- Every slider says its value above its right end: widths in millimetres as they are on paper, type in points, the rest in percent.
- Shapes are drawn by dragging, from a tool of their own. Holding still at the end of a pen stroke still tidies it into one.
- Paste is in the tray, in the More menu, and where you tap empty paper with the lasso. It takes a picture copied in any app, or else what was copied here. Nobody should have to save a picture first.
- Waiting shows our sign: a line is written, then written again in rose, with words that say what is happening. It covers the screen while the app, a notebook, a backup or a copy opens, and sits small on a page whose PDF is not drawn yet. It comes after a quarter of a second, so quick work never flashes it. When the app starts or is refreshed the screen is empty, so there it shows at once, stays about half a second, and fades while the page under it already takes the pen. Work that can count its steps has the progress bar instead.
- Every choice of colour is a few ready-made dots, then a wheel behind a button. Touch the wheel for the colour, and slide for its brightness. Covers keep their own set, since their pictures are drawn for it.
- Panels float over the paper and never resize it.
- Add page sits under every page. Between two pages it shows only where there is room, so it never covers ink. The space between pages is set in the More menu and kept on the device.

## Rules

1. Touch targets are 44 px. Ink and width buttons in the narrow tray may be 38 to 40 px one way.
2. Nothing animates while the pen is down.
3. Anything destructive can be undone from the message that reports it. Avoid "Are you sure?". There are three exceptions: deleting for good from the bin, the one-time reminder before the first recording, and a recording that was cut off, because nobody notices a light going out.
4. A tool's state is never shown by colour alone.
5. Respect reduced motion, the dark setting and the iPad's safe areas.
6. Draw your own icons: 24 px grid, 1.7 px line, round ends. They live in `icons.js`.
7. Every button that does something has an icon. Put its words beside it, except in the top bar, the back button, the tray's icon grid, the narrow tray, the pager and under thumbnails, where space is short. Those need an `aria-label`, which also becomes the tooltip. Choices, such as Left or Right, are words only. Shapes and line styles are pictures instead, drawn by the code that draws them on the page, and named for VoiceOver.
8. One action, one icon, everywhere. Duplicate is never drawn as Copy.
9. A job that may take over a quarter of a second shows the progress dialog, with Cancel.

## Templates

Columns are not a template. They are lines from the top edge to the bottom edge, added to whichever plain paper is picked, and another plain paper keeps them. On grid and dots they fall on a line of the grid. Their colour and width can be changed while there are columns. Without a colour of their own they follow the colour of the paper.

A template is a paper, drawn by `drawPaper()` in `render.js`. It has lines and boxes but no words, leaves room for a title, and fits every page size. Its picture in the picker comes from the same code, with thicker lines. To add one, name it in `TEMPLATES` in `model.js` and `PAPER_NAMES` in `kit.js`, and draw it. The tests check that it stays on the page.

## Page colours

White, Canary and Night have colours chosen by hand. For any other, `toneOf()` in `render.js` works out the lines, the margin and the words on the tab, so they show on light and dark pages alike. Ready-made ones are soft enough to write on with every pen.

## Cursors

The mouse shows what it would do: a crosshair draws, an I-beam types, a hand moves the page, crossed arrows move a thing, a pointing finger opens or picks up, and a handle shows its direction. The eraser shows only its ring. All of it is in `cursorAt()` in `editor.js`.

## Voice

Plain and brief. "Your notes are hidden. Write this page again from memory." Say what the person sees, not how it is built: "From memory", never "layer 1".
