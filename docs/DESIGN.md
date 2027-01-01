# Design

## Idea

Carbon copy pads. A white top sheet, a canary second, a rose third, and everything in carbon blue. The colours are not decoration: they tell you which pass you are on.

- White sheet: your notes.
- Rose sheet: you are writing from memory.
- Canary and rose edges behind every sheet: there is always a copy underneath.

## Tokens

| Name | Value | Use |
|---|---|---|
| canary | `#ffd83d` | The shelf's ground, second-sheet edge. Main button at night |
| carbon | `#22307a` | Top bar, selected tool, pager |
| deep | `#19235c` | Desk behind the paper, text on light |
| rose | `#f59bb5` | Third-sheet edge, the From memory tab |
| rose sheet | `#ffdbe5` | Paper and hint strip in From memory |
| hot | `#d4145a` | Focus, selection, second-pass ink in Compare, toasts |
| white | `#ffffff` | Paper, dock, menus |

The shelf has a day and a night version. The desk is dark blue in both, so paper always stands out.

**Type.** Familjen Grotesk for everything, 400 to 700, with system fallbacks. The wordmark is set large and tight with a rose second impression slightly out of register. Only the wordmark does that.

**Shape.** Paper has near-square corners (3 px). Controls are 8 to 12 px. Shadows are hard offsets, like stacked sheets. No blur, no gradients, except the two-tone Compare tab.

## Layout

- Tools sit in a dock at the side, left or right by choice, so the writing hand does not cover them. On phones it runs along the bottom.
- The three views sit in the middle of the top bar because they are the product's main idea.
- Tap a tool to choose it. Tap it again for its colours and width.
- Panels float over the paper and never resize it.

## Rules

1. Touch targets are 44 px. The dock's colour and width buttons may be 38 px high because they sit 46 px wide in a column.
2. Nothing animates while the pen is down.
3. Anything destructive can be undone from the message that reports it. Avoid "Are you sure?".
4. A tool's state is never shown by colour alone.
5. Respect reduced motion, the dark setting and the iPad's safe areas.
6. Draw your own icons: 24 px grid, 1.7 px line, round ends.

## Voice

Plain and brief. "Your notes are hidden. Write this page again from memory." Say what the person sees, not how it is built: "From memory", never "layer 1".
