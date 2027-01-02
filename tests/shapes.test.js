import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { SHAPES } from '../app/js/core/objects.js';
import { adjust, between, recognise, straighten } from '../app/js/core/shapes.js';

const real = JSON.parse(readFileSync(new URL('strokes.json', import.meta.url), 'utf8'));
const pts = (xy, k = 1) => { const out = []; for (let i = 0; i < xy.length; i += 2) out.push(xy[i] * k, xy[i + 1] * k, 0.5); return out; };

for (const [shape, list] of Object.entries(real.shapes)) {
  test(`hand-drawn ${shape}: at least 18 of 20 snap to it`, () => {
    const got = list.map((s) => recognise(pts(s))?.shape ?? 'nothing');
    assert.equal(list.length, 20);
    assert.ok(got.filter((g) => g === shape).length >= 18, got.join(' '));
  });
}

test('50 handwritten words never snap, even written large', () => {
  assert.equal(real.words.length, 50);
  for (const k of [0.7, 1, 1.5]) for (const [word, s] of real.words) assert.equal(recognise(pts(s, k)), null, `${word} at ${k}`);
});

test('ticks, braces, stars and crossings are left alone', () => {
  for (const [name, s] of real.signs) assert.equal(recognise(pts(s)), null, name);
});

test('a dot, a dot held still and a small letter O are never shapes', () => {
  assert.equal(recognise([5, 5, 0.5]), null);
  assert.equal(recognise([5, 5, 0.5, 5, 5, 0.5, 5, 5, 0.5]), null);
  const o = []; for (let t = 0; t <= 6.3; t += 0.2) o.push(50 + 15 * Math.cos(t), 50 + 15 * Math.sin(t), 0.5);
  assert.equal(recognise(o), null);
});

test('a real hand: slow, shaking, bowed or hooked, and resting at the end, it still meant a line', () => {
  let seed = 3;
  const noise = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648 - 0.5);
  const hand = ({ len, speed = 200, arc = 0, hook = 0, shake = 0.3, wave = 0 }) => { // 240 samples a second, then half a second at rest
    const n = Math.round((len / speed) * 240), out = [];
    for (let i = 0; i <= n + 120; i++) { const t = Math.min(1, i / n); out.push(100 + len * t + noise() * shake * 2, 200 + len * arc * Math.sin(Math.PI * t) + wave * Math.sin(t * 25) + Math.sin(i / 8) * shake * 2 + noise() * shake * 2 - (t < 0.08 ? hook * (1 - t / 0.08) : 0), 0.5); }
    return out;
  };
  for (const len of [60, 150, 400]) for (const how of [{}, { speed: 45, shake: 0.5 }, { arc: 0.08 }, { hook: 7 }]) {
    const p = hand({ len, ...how }), said = `${len} pt ${JSON.stringify(how)}`;
    assert.ok(straighten(p), `highlighter: ${said}`);
    assert.equal(recognise(p)?.shape, 'line', `pen: ${said}`);
  }
  for (const how of [{ arc: 0.2 }, { arc: 0.3 }, { wave: 8 }]) { assert.equal(straighten(hand({ len: 150, ...how })), null); assert.notEqual(recognise(hand({ len: 150, ...how }))?.shape, 'line'); }
});

test('a shape dragged any way fills the same box, upright, and nearly square becomes square', () => {
  for (const [kind, n] of Object.entries(SHAPES)) {
    const pts = between(kind, 10, 20, 110, 80);
    assert.equal(pts.length, n * 2, kind);
    assert.ok(pts.every((v, i) => (i % 2 ? v >= 20 && v <= 80 : v >= 10 && v <= 110)), kind);
    if (n > 2) for (const way of [[110, 80, 10, 20], [110, 20, 10, 80], [10, 80, 110, 20]]) assert.deepEqual(between(kind, ...way), pts, kind);
  }
  assert.deepEqual(between('rect', 0, 0, 100, 96), [0, 0, 100, 0, 100, 100, 0, 100]);
  assert.deepEqual(between('rect', 100, 100, 0, 4), [0, 0, 100, 0, 100, 100, 0, 100]);
  assert.deepEqual(between('arrow', 0, 0, 100, 3), [0, 0, 100, 0]);
});

test('clean shapes: nearly level is level, and the pen can still stretch them', () => {
  const [x0, y0, x1, y1] = recognise([0, 0, 0.5, 50, 1, 0.5, 100, 3, 0.5]).pts;
  assert.ok(y0 === y1 && y0 > 0 && y0 < 3 && Math.abs(x0) < 1 && Math.abs(x1 - 100) < 1, 'level, through the middle of what was drawn');
  assert.deepEqual(adjust({ shape: 'line', pts: [0, 0, 100, 0] }, { x: 98, y: 2 }, { x: 98, y: 102 }), [0, 0, 100, 100]);
  assert.deepEqual(adjust({ shape: 'rect', pts: [0, 0, 10, 0, 10, 10, 0, 10] }, { x: 10, y: 5 }, { x: 15, y: 5 }), [-5, -5, 15, -5, 15, 15, -5, 15]);
});

test('a wobbly highlight becomes a level line, and a curve, a loop, a zigzag and a dot do not', () => {
  const draw = (n, at) => Array.from({ length: n + 1 }, (_, i) => [...at(i / n), 0.5]).flat();
  const wobbly = draw(80, (t) => [100 + 300 * t, 200 + 8 * t + Math.sin(t * 9) * 4 + (t < 0.03 ? 9 : 0)]), line = straighten(wobbly); // it hooks as the pen lands
  const ys = line.filter((_, i) => i % 3 === 1), xs = line.filter((_, i) => i % 3 === 0);
  assert.ok(ys.every((y) => y === ys[0]) && Math.abs(ys[0] - 204) < 2.5, `level, through the middle: ${ys[0]}`);
  assert.ok(Math.abs(xs[0] - 100) < 1 && Math.abs(xs.at(-1) - 400) < 1 && xs.length > 70, 'as long as it was drawn, with points all along');
  const back = straighten(draw(40, (t) => [400 - 300 * t, 200])), slope = straighten(draw(40, (t) => [100 + 200 * t, 100 + 100 * t + Math.sin(t * 20)]));
  assert.ok(back[0] === 400 && back.at(-3) === 100, 'drawn leftwards, it stays so');
  assert.ok(Math.abs((slope.at(-2) - slope[1]) / (slope.at(-3) - slope[0]) - 0.5) < 0.02, 'a sloping line keeps its slope');
  const up = straighten(draw(40, (t) => [50 + Math.sin(t * 9), 300 - 200 * t]));
  assert.ok(up[0] === up.at(-3) && up[1] > up.at(-2), 'upright too');
  for (const [name, pts] of Object.entries({
    curve: draw(60, (t) => [100 + 200 * t, 200 - 50 * Math.sin(t * Math.PI)]), loop: draw(60, (t) => [100 + 60 * Math.cos(t * 6.3), 100 + 20 * Math.sin(t * 6.3)]),
    zigzag: draw(90, (t) => [100 + 150 * t, 100 + 8 * (Math.round(t * 30) % 2)]), 'there and back': draw(60, (t) => [100 + 200 * Math.sin(t * Math.PI * 0.9), 100]),
    dot: [10, 10, 0.5], 'a dot that rests': [10, 10, 0.5, 10, 10, 0.5, 10, 10, 0.5], tick: draw(20, (t) => [10 + 10 * t, 10]) })) assert.equal(straighten(pts), null, name);
});
