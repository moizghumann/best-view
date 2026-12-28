import { expect, test } from 'vitest';
import { cutIntoTiles } from '../src/match/tiles.ts';

test('puts the points of a tile together, in the order they came, with their colours', () => {
  const xyz = Float32Array.from([1, 1, 1, -5, 1, 1, 2, 2, 2, -6, 2, 2, 3, 3, 3]);
  const rgb = Uint8Array.from([10, 10, 10, 20, 20, 20, 30, 30, 30, 40, 40, 40, 50, 50, 50]);
  const cut = cutIntoTiles({ xyz, rgb }, 10);
  expect(cut.tiles.map(({ start, count }) => [start, count])).toEqual([[0, 3], [3, 2]]);
  expect([...cut.xyz]).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3, -5, 1, 1, -6, 2, 2]);
  expect([...cut.rgb].filter((_, i) => i % 3 === 0)).toEqual([10, 30, 50, 20, 40]);
  for (const { start, count, sphere } of cut.tiles) {
    for (let i = start; i < start + count; i++) {
      expect(sphere.center.distanceTo({ x: cut.xyz[i * 3]!, y: cut.xyz[i * 3 + 1]!, z: cut.xyz[i * 3 + 2]! })).toBeLessThanOrEqual(sphere.radius);
    }
  }
});
