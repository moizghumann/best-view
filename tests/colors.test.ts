import { describe, expect, it } from 'vitest';
import { steadyColors } from '../src/data/colors.ts';

/** A flat sheet of points a centimetre apart, dark on the left and light on the right. */
const sheet = () => {
  const [xyz, rgb]: number[][] = [[], []];
  for (let x = 0; x < 20; x++) {
    for (let y = 0; y < 20; y++) {
      xyz!.push(x / 100, y / 100, 0);
      rgb!.push(...Array(3).fill(x < 10 ? 40 : 200));
    }
  }
  return { xyz: Float32Array.from(xyz!), rgb: Uint8Array.from(rgb!) };
};

describe('steadyColors', () => {
  it('evens out a lone point of another colour', () => {
    const points = sheet();
    points.rgb.set([255, 230, 0], (4 * 20 + 7) * 3);
    expect([...steadyColors(points, 0.025).rgb.subarray((4 * 20 + 7) * 3, (4 * 20 + 7) * 3 + 3)]).toEqual([40, 40, 40]);
  });

  it('keeps an edge where it is', () => {
    const points = sheet();
    expect(steadyColors(points, 0.025).rgb).toEqual(points.rgb);
  });

  it('leaves a point with no neighbours alone', () => {
    const lone = { xyz: Float32Array.of(-3, 5, 2), rgb: Uint8Array.of(9, 80, 200) };
    expect(steadyColors(lone, 0.025).rgb).toEqual(lone.rgb);
  });
});
