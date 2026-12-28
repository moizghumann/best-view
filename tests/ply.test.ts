import { expect, test } from 'vitest';
import { readPly, writePly } from '../src/data/ply.ts';

test('points survive being written and read', () => {
  const points = {
    xyz: Float32Array.from([1.5, -2, 3, 4, 5.25, -6]),
    rgb: Uint8Array.from([255, 0, 10, 20, 30, 40]),
  };
  expect(readPly(writePly(points))).toEqual(points);
});

test('other properties between position and colour are skipped', () => {
  const header = new TextEncoder().encode(['ply', 'format binary_little_endian 1.0', 'comment x',
    'element vertex 1', 'property double x', 'property double y', 'property double z',
    'property float nx', 'property uchar red', 'property uchar green', 'property uchar blue',
    'end_header', ''].join('\n'));
  const file = new Uint8Array(header.length + 31);
  file.set(header);
  const view = new DataView(file.buffer, header.length);
  [7, 8, 9].forEach((v, i) => view.setFloat64(i * 8, v, true));
  file.set([1, 2, 3], header.length + 28);
  expect(readPly(file)).toEqual({ xyz: Float32Array.from([7, 8, 9]), rgb: Uint8Array.from([1, 2, 3]) });
});

test('a file that is cut short is refused', () => {
  const file = writePly({ xyz: new Float32Array(6), rgb: new Uint8Array(6) });
  expect(() => readPly(file.subarray(0, file.length - 1))).toThrow('cut short');
});
