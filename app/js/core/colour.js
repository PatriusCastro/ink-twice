// Sums with colours, all as '#rrggbb'.
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** a with a part t of b in it. */
export const mix = (a, b, t) => '#' + rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * t).toString(16).padStart(2, '0')).join('');
/** As the colour wheel has it: hue in degrees, strength and brightness from 0 to 1. */
export function toHsv(hex) {
  const [r, g, b] = rgb(hex).map((v) => v / 255), v = Math.max(r, g, b), d = v - Math.min(r, g, b);
  const h = !d ? 0 : v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, v ? d / v : 0, v];
}
export const fromHsv = (h, s, v) => '#' + [5, 3, 1].map((n) => { const k = (n + h / 60) % 6; return Math.round(255 * v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, '0'); }).join('');
/** How light it looks, 0 to 1, as WCAG counts it. */
export function light(hex) {
  const [r, g, b] = rgb(hex).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** Is white writing easier to read on it than black? */
export const isDark = (hex) => light(hex) < 0.18;

/**
 * The app's colours for a screen colour of your own: { dark, vars }, by the names in styles.css.
 * Words that would be hard to read on it get stronger. On a dark one, buttons and menus take its hue.
 */
export function screenColours(hex) {
  const dark = isDark(hex), [ink, soft, most] = dark ? ['#eaf2fd', '#a9bbd6', '#ffffff'] : ['#13243f', '#4a5c78', '#000000'];
  const words = contrast(ink, hex) >= 4.5 ? ink : most, vars = { ground: hex, desk: hex, ink: words, soft: contrast(soft, hex) >= 4.5 ? soft : words };
  if (!dark) return { dark, vars };
  let deep = hex;
  while (light(deep) > 0.03) deep = mix(deep, '#000000', 0.1);
  const card = mix(deep, '#ffffff', 0.1);
  return { dark, vars: { ...vars, card, tab: card, pouch: mix(deep, '#ffffff', 0.16), tint: mix(deep, '#ffffff', 0.2), line: mix(deep, '#ffffff', 0.45), bar: mix(deep, '#000000', 0.3), tray: mix(deep, '#000000', 0.5) } };
}
