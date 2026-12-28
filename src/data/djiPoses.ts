import { MathUtils } from 'three';
import { djiQuaternion, verticalFov } from './dji.ts';
import type { PosesFile } from './poses.ts';

/** What DJI saves in one photo. Angles are in degrees, heights in metres above take-off. */
export interface DjiShot {
  id: string;
  flight: number;
  lat: number;
  lon: number;
  absoluteAltitude: number;
  relativeAltitude: number;
  /**
   * The drone's heading (`FlightYawDegree`). The camera turns with the drone, and in these photos
   * its own `GimbalYawDegree` is 10 to 20 degrees off.
   */
  yaw: number;
  pitch: number;
  roll: number;
  focal35: number;
  width: number;
  height: number;
}

type Ground = [x: number, z: number];

/** Metres east and south of the origin. */
function groundPosition(shot: DjiShot, origin: DjiShot): Ground {
  const { degToRad } = MathUtils;
  return [
    degToRad(shot.lon - origin.lon) * Math.cos(degToRad(origin.lat)) * 6378137,
    -degToRad(shot.lat - origin.lat) * 6371000,
  ];
}

/** The point nearest to all the lines that start at `from` and run along the compass bearing `yaw`. */
export function nearestPoint(lines: { from: Ground; yaw: number }[]): Ground {
  // Least squares: each line adds I - ddᵀ, which measures distance across the line only.
  let xx = 0, xz = 0, zz = 0, bx = 0, bz = 0;
  for (const { from: [x, z], yaw } of lines) {
    const dx = Math.sin(MathUtils.degToRad(yaw));
    const dz = -Math.cos(MathUtils.degToRad(yaw));
    const a = 1 - dx * dx, b = -dx * dz, c = 1 - dz * dz;
    xx += a; xz += b; zz += c;
    bx += a * x + b * z;
    bz += b * x + c * z;
  }
  const det = xx * zz - xz * xz;
  if (det < 1e-6 * lines.length ** 2) {
    throw new Error('the photos all face the same way, so they do not show where the tower is');
  }
  return [(zz * bx - xz * bz) / det, (xx * bz - xz * bx) / det];
}

/**
 * Builds `poses.json`. The first shot is the origin. The tower stands where the centre lines of
 * the orbit flights meet.
 */
export function posesFromDji(
  shots: DjiShot[], orbitFlights: number[], towerHeight: number,
): PosesFile {
  const origin = shots[0];
  if (!origin) throw new Error('there are no photos');
  const placed = shots.map((shot) => ({ shot, ground: groundPosition(shot, origin) }));
  const orbits = placed.filter(({ shot }) => orbitFlights.includes(shot.flight));
  return {
    version: 1,
    source: 'dji',
    origin: { lat: origin.lat, lon: origin.lon, alt: origin.absoluteAltitude },
    tower: {
      center: nearestPoint(orbits.map(({ shot, ground }) => ({ from: ground, yaw: shot.yaw }))),
      height: towerHeight,
    },
    photos: placed.map(({ shot, ground: [x, z] }) => ({
      id: shot.id,
      full: `photos/${shot.id}.jpg`,
      thumb: `thumbs/${shot.id}.jpg`,
      flight: shot.flight,
      position: [x, shot.relativeAltitude, z],
      quaternion: djiQuaternion(shot.yaw, shot.pitch, shot.roll).toArray(),
      vfov: verticalFov(shot.focal35, shot.width, shot.height),
      aspect: shot.width / shot.height,
    })),
  };
}
