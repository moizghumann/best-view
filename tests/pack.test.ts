import { describe, expect, test } from 'vitest';
import {
  BLOCKS, blockStart, decodeBlocks, encodeBlocks, LEVELS, packCloud, packColor, STRIDE, unpackColor,
} from '../src/data/pack.ts';

/** A wall and a floor, unevenly covered. */
function room(count: number) {
  const xyz = new Float32Array(count * 3);
  const rgb = new Uint8Array(count * 3);
  let seed = 9;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < count; i++) {
    const wall = i % 3 === 0;
    xyz.set([random() ** 2 * 40 - 20, wall ? random() * 10 : 0, wall ? 5 : random() * 30], i * 3);
    rgb.set([random() * 255, random() * 255, random() * 255], i * 3);
  }
  return { xyz, rgb };
}

const points = room(50_000);
const { cloud, data } = packCloud(points, 4000, 0.002);

describe('packCloud', () => {
  test('keeps every point, to within half a step', () => {
    expect(cloud.count).toBe(50_000);
    const key = (x: number, y: number, z: number) => x * 1e8 + y * 1e4 + z;
    const back: number[] = [];
    const asked: number[] = [];
    for (let i = 0; i < cloud.count; i++) {
      back.push(key(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!));
      const [x, y, z] = [0, 1, 2].map((a) => Math.round((points.xyz[i * 3 + a]! - cloud.origin[a]!) / cloud.unit));
      asked.push(key(x!, y!, z!));
    }
    expect(back.sort((a, b) => a - b)).toEqual(asked.sort((a, b) => a - b));
  });

  test('cuts tiles that follow one another, none too full, each inside its sphere', () => {
    let at = 0;
    for (const tile of cloud.tiles) {
      expect(tile.start).toBe(at);
      expect(tile.count).toBeLessThanOrEqual(4000);
      for (let i = at; i < at + tile.count; i++) {
        const away = Math.hypot(...[0, 1, 2].map((a) => cloud.origin[a]! + data[i * 4 + a]! * cloud.unit - tile.center[a]!));
        expect(away).toBeLessThanOrEqual(tile.radius + 1e-6);
      }
      at += tile.count;
    }
    expect(at).toBe(cloud.count);
  });

  test('makes every block an even sample of its tile', () => {
    const tile = cloud.tiles.reduce((a, b) => (b.count > a.count ? b : a));
    const middle = (from: number, to: number) => {
      let sum = 0;
      for (let i = tile.start + from; i < tile.start + to; i++) sum += data[i * 4]!;
      return sum / (to - from) * cloud.unit;
    };
    for (let block = 0; block < BLOCKS; block++) {
      const [from, to] = [blockStart(tile.count, block), blockStart(tile.count, block + 1)];
      expect(Math.abs(middle(from, to) - middle(0, tile.count))).toBeLessThan(tile.radius * 0.03);
    }
  });

  test('judges how far apart points on a surface are', () => {
    const flat = { xyz: new Float32Array(40_000 * 3), rgb: new Uint8Array(40_000 * 3) };
    for (let i = 0; i < 40_000; i++) flat.xyz.set([i % 200 * 0.05, 1, Math.floor(i / 200) * 0.05], i * 3);
    const [tile] = packCloud(flat, 100_000, 0.001).cloud.tiles;
    expect(tile!.gap).toBeGreaterThan(0.04);
    expect(tile!.gap).toBeLessThan(0.07);
  });
});

test('blocks come back as they went in', () => {
  for (const { start, count } of cloud.tiles) {
    const tile = data.subarray(start * STRIDE, (start + count) * STRIDE);
    const back = new Uint16Array(tile.length);
    for (const level of LEVELS) decodeBlocks(encodeBlocks(tile, count, level), count, level, back, blockStart(count, level[0]));
    expect(back).toEqual(tile);
  }
});

test('brightness survives exactly, and colour on average', () => {
  for (const color of [[120, 120, 120], [90, 140, 60], [200, 60, 40], [40, 80, 160]] as const) {
    const sum = [0, 0, 0];
    for (let i = 0; i < 1000; i++) {
      const back = unpackColor(packColor(color[0], color[1], color[2], (i + 0.5) / 1000));
      back.forEach((v, a) => { sum[a]! += v / 1000; });
      expect(Math.abs((back[0] + 2 * back[1] + back[2]) / 4 - (color[0] + 2 * color[1] + color[2]) / 4)).toBeLessThan(0.51);
    }
    sum.forEach((v, a) => expect(Math.abs(v - color[a]!)).toBeLessThan(6));
  }
});
