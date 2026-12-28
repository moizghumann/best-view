import { expect, test } from 'vitest';
import { withoutStrays } from '../src/match/strays.ts';

/** A flat square of ground, and a small clump high above it. */
function scene() {
  const xyz: number[] = [];
  for (let x = 0; x < 80; x++) for (let z = 0; z < 80; z++) xyz.push(x / 2, 0, z / 2);
  xyz.push(10, 30, 10, 10.2, 30, 10);
  return { xyz: Float32Array.from(xyz), rgb: new Uint8Array(xyz.length).map((_, i) => i % 251) };
}

test('drops a clump that floats loose and keeps the ground with its colours', () => {
  const clean = withoutStrays(scene(), 0);
  expect(clean.xyz.length / 3).toBe(6400);
  expect(Math.max(...clean.xyz.filter((_, i) => i % 3 === 1))).toBe(0);
  expect(clean.rgb).toEqual(scene().rgb.slice(0, 6400 * 3));
});

test('leaves a sparse cloud alone', () => {
  expect(withoutStrays(scene()).xyz.length / 3).toBe(6402);
});
