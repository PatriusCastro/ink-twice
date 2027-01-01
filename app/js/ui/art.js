// Original drawings for the pencil case look: cover pictures and the pens in the tray.
// Colours come from CSS variables, so every picture works on every cover.
const dot = (x, y, r, c, more = '') => `<circle cx="${x}" cy="${y}" r="${r}" fill="var(--${c})"${more}/>`;
const line = (d, c, w) => `<path d="${d}" stroke="var(--${c})" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const shape = (d, c) => `<path d="${d}" fill="var(--${c})"/>`;
const box = (x, y, w, h, r, c) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="var(--${c})"/>`;

const ART = {
  page: box(74, 18, 108, 140, 6, 'main') + line('M92 50h72M92 76h72M92 102h46', 'tint', 8),
  squiggle: line('M62 146c22-60 44-60 52-24s24 30 40-8 34-36 50-14', 'tint', 11) + line('M52 116c22-60 44-60 52-24s24 30 40-8 34-36 50-14', 'main', 11),
  drop: shape('M128 14S78 74 78 112a50 50 0 00100 0C178 74 128 14 128 14z', 'tint') + line('M96 114a32 32 0 0030 32', 'main', 9),
  cell: box(52, 26, 160, 124, 44, 'tint') + dot(106, 88, 34, 'cover') + dot(106, 88, 13, 'pop') + dot(172, 60, 12, 'main') + dot(178, 114, 16, 'main'),
  hand: line('M70 74v14M70 110v22M100 50v24M100 96v22M130 40v24M130 86v22M160 54v24M160 100v22M190 84v14M190 120v14', 'main', 18) + box(84, 140, 92, 26, 13, 'main'),
  flask: shape('M112 26h32v44l42 66a14 14 0 01-12 22H82a14 14 0 01-12-22l42-66z', 'main') + shape('M97 106h62l20 32a8 8 0 01-7 12H84a8 8 0 01-7-12z', 'tint') + line('M104 24h48', 'main', 14) + dot(116, 130, 8, 'pop') + dot(142, 118, 6, 'pop'),
  sums: line('M84 32v44M62 54h44', 'main', 14) + line('M150 54h44', 'tint', 14) + line('M68 108l32 32M100 108l-32 32', 'tint', 14) + line('M150 114h44M150 136h44', 'main', 14),
  speech: shape('M58 30h100a16 16 0 0116 16v42a16 16 0 01-16 16H96l-24 22v-22H58a16 16 0 01-16-16V46a16 16 0 0116-16z', 'main') + line('M64 56h62M64 78h30', 'cover', 7) + shape('M128 84h66a14 14 0 0114 14v30a14 14 0 01-14 14h-4v20l-22-20h-40a14 14 0 01-14-14V98a14 14 0 0114-14z', 'pop'),
  globe: dot(128, 86, 62, 'tint') + line('M68 86h120M128 26c-34 34-34 86 0 120M128 26c34 34 34 86 0 120', 'main', 8) + line('M96 166h64', 'pop', 10),
  column: shape('M128 20l66 34H62z', 'main') + line('M84 76v56M128 76v56M172 76v56', 'tint', 18) + box(62, 146, 132, 16, 5, 'main'),
  music: line('M104 126V44l74-16v82', 'main', 12) + line('M104 70l74-16', 'main', 12) + dot(86, 128, 22, 'tint') + dot(160, 112, 22, 'pop'),
  planet: dot(128, 86, 44, 'tint') + line('M88 106c-30 20-44 36-36 42 12 8 58-16 100-50s58-66 48-74c-8-6-28 4-54 22', 'main', 9) + dot(70, 44, 7, 'pop') + dot(186, 140, 9, 'pop'),
};
export const PICTURE_NAMES = { page: 'First page', squiggle: 'Squiggle', drop: 'Drop', cell: 'Cell', hand: 'Hand bones', flask: 'Flask', sums: 'Sums', speech: 'Speech', globe: 'Globe', column: 'Temple', music: 'Music', planet: 'Planet' };
export const COVER_NAMES = { carbon: 'Blue', mint: 'Green', tomato: 'Red', sun: 'Yellow', rose: 'Pink', graphite: 'Grey', paper: 'White' };
export const picture = (name) => `<svg viewBox="40 0 176 176" fill="none" aria-hidden="true">${ART[name] ?? ART.page}</svg>`;

// Each pen points right, and its barrel runs off the left so it can slide out of the tray. --c is its ink.
const PEN = {
  fountain: '<path d="M-60 9H112v30H-60z" fill="#3a63e6"/><path d="M98 9h9v30h-9z" fill="var(--c)"/><path d="M112 13h12l34 11-34 11h-12z" fill="#8296ba"/><path d="M128 24h30" stroke="#13243f" stroke-width="2"/>',
  ball: '<path d="M-60 11H116v26H-60z" fill="#566b92"/><path d="M102 11h9v26h-9z" fill="var(--c)"/><path d="M116 12l30 9v6l-30 9z" fill="#ffce3a"/><path d="M146 24h7" stroke="#8296ba" stroke-width="5" stroke-linecap="round"/>',
  marker: '<path d="M-60 5H116v38H-60z" fill="#ffce3a"/><path d="M116 11h16v26h-16z" fill="#fff"/><path d="M132 15l18 4v14l-18-2z" fill="var(--c)"/>',
  eraser: '<path d="M-60 6H104v36H-60z" fill="#fff"/><path d="M100 6h34a10 10 0 0110 10v16a10 10 0 01-10 10h-34z" fill="#ff8fb2"/>',
};
export const pen = (name) => `<svg viewBox="0 0 160 48" width="160" height="48" fill="none" aria-hidden="true">${PEN[name]}</svg>`;
