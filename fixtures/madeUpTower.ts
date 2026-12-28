import { MathUtils } from 'three';
import { djiQuaternion, verticalFov } from '../src/data/dji.ts';
import type { PosesFile } from '../src/data/poses.ts';

/**
 * A made-up tower photographed on two orbits, in the same format as real flights. The camera is
 * a Mavic 2 Pro. Positions wander a little, as a drone does, but the same way on every run.
 */
const HEIGHT = 45;
const PHOTOS_PER_ORBIT = 40;
const ORBITS = [
  { flight: 1, radius: 16, y: 42, aimY: 38.5 },
  { flight: 2, radius: 26, y: 22, aimY: 20 },
];
const WIDTH = 5472;
const LENGTH = 3648;

export function madeUpPoses(): PosesFile {
  let seed = 42;
  const wander = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.8;

  const shots = ORBITS.flatMap(({ flight, radius, y, aimY }) =>
    Array.from({ length: PHOTOS_PER_ORBIT }, (_, i) => {
      const bearing = (i / PHOTOS_PER_ORBIT) * 2 * Math.PI;
      const position: [number, number, number] = [
        radius * Math.sin(bearing) + wander(), y + wander(), -radius * Math.cos(bearing) + wander()];
      const [px, py, pz] = position;
      const yaw = MathUtils.radToDeg(Math.atan2(-px, pz));
      const pitch = MathUtils.radToDeg(Math.atan2(aimY - py, Math.hypot(px, pz)));
      return { flight, id: `TEST_${flight}${String(i + 1).padStart(3, '0')}`, position, yaw, pitch };
    }));

  // The first photo is the origin, so the tower itself stands some way off it.
  const [ox, , oz] = shots[0]!.position;
  return {
    version: 1,
    source: 'made-up',
    origin: { lat: 0, lon: 0, alt: 0 },
    tower: { center: [-ox, -oz], height: HEIGHT },
    photos: shots.map(({ id, flight, position: [x, y, z], yaw, pitch }) => ({
      id,
      full: `photos/${id}.jpg`,
      thumb: `thumbs/${id}.jpg`,
      flight,
      position: [x - ox, y, z - oz],
      quaternion: djiQuaternion(yaw, pitch, 0).toArray(),
      vfov: verticalFov(28, WIDTH, LENGTH),
      aspect: WIDTH / LENGTH,
    })),
  };
}
