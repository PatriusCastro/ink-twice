import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { adjust, recognise } from '../app/js/core/shapes.js';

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

test('clean shapes: nearly level is level, and the pen can still stretch them', () => {
  assert.deepEqual(recognise([0, 0, 0.5, 50, 1, 0.5, 100, 3, 0.5]).pts, [0, 0, 100, 0]);
  assert.deepEqual(adjust({ shape: 'line', pts: [0, 0, 100, 0] }, { x: 98, y: 2 }, { x: 98, y: 102 }), [0, 0, 100, 100]);
  assert.deepEqual(adjust({ shape: 'rect', pts: [0, 0, 10, 0, 10, 10, 0, 10] }, { x: 10, y: 5 }, { x: 15, y: 5 }), [-5, -5, 15, -5, 15, 15, -5, 15]);
});
