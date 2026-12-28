import { expect, test } from 'vitest';
import { MathUtils, Vector3 } from 'three';
import { nearestPoint, posesFromDji, type DjiShot } from '../src/data/djiPoses.ts';
import { parsePoses } from '../src/data/poses.ts';

const shot = (id: string, over: Partial<DjiShot> = {}): DjiShot => ({
  id, flight: 1, lat: 38, lon: -85, absoluteAltitude: 200, relativeAltitude: 50,
  yaw: 0, pitch: 0, roll: 0, focal35: 28, width: 5472, height: 3648, ...over,
});

/** Eight shots 20 m from a tower, all aimed at it, starting due north of it. */
const orbit = (flight: number): DjiShot[] => Array.from({ length: 8 }, (_, i) => {
  const bearing = (i * Math.PI) / 4;
  const north = 20 * Math.cos(bearing), east = 20 * Math.sin(bearing);
  return shot(`F${flight}_${i}`, {
    flight,
    lat: 38 + MathUtils.radToDeg(north / 6371000),
    lon: -85 + MathUtils.radToDeg(east / (6378137 * Math.cos(MathUtils.degToRad(38)))),
    yaw: i * 45 - 180,
  });
});

test('north is -z, east is +x, and height is measured from take-off', () => {
  const { photos, origin } = posesFromDji([
    shot('origin'),
    shot('north', { lat: 38.0001, yaw: 90 }),
    shot('east', { lon: -84.9999, relativeAltitude: 60 }),
  ], [1], 45);
  expect(origin).toEqual({ lat: 38, lon: -85, alt: 200 });
  expect(photos[0]!.position).toEqual([expect.closeTo(0), 50, expect.closeTo(0)]);
  expect(photos[1]!.position).toEqual([expect.closeTo(0), 50, expect.closeTo(-11.12, 2)]);
  expect(photos[2]!.position).toEqual([expect.closeTo(8.77, 2), 60, expect.closeTo(0)]);
});

test('the tower stands where the orbit photos aim', () => {
  const { tower } = posesFromDji(orbit(1), [1], 45);
  // The first photo is the origin and is 20 m north of the tower.
  expect(tower.center[0]).toBeCloseTo(0, 2);
  expect(tower.center[1]).toBeCloseTo(20, 2);
});

test('flights that are not orbits do not move the tower', () => {
  const stray = shot('stray', { flight: 9, lat: 38.001, yaw: 77 });
  const { tower, photos } = posesFromDji([...orbit(1), stray], [1], 45);
  expect(photos).toHaveLength(9);
  expect(tower.center[1]).toBeCloseTo(20, 2);
});

test('photos that all face the same way cannot place the tower', () => {
  expect(() => nearestPoint([{ from: [0, 0], yaw: 30 }, { from: [5, 0], yaw: 30 }])).toThrow();
});

test('the viewer accepts the result, and every photo points at the tower', () => {
  const tower = parsePoses(posesFromDji(orbit(1), [1], 45));
  for (const p of tower.photos) {
    const forward = new Vector3(0, 0, -1).applyQuaternion(p.quaternion);
    const toTower = tower.center.clone().sub(p.position).setY(0);
    expect(forward.angleTo(toTower)).toBeLessThan(0.01);
  }
});
