import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { nearestPoint } from './djiPoses.ts';
import type { PosesFile } from './poses.ts';

/** One photo that OpenDroneMap placed. */
export interface OdmShot {
  filename: string;
  width: number;
  height: number;
  /** Focal length as a share of the longer side of the photo. */
  focal: number;
  /** Where the camera was, in metres east, north and up of the reconstruction's zero. */
  position: [number, number, number];
  /** Angle-axis, world to camera. The camera's y points down and its z forward. */
  rotation: [number, number, number];
}

/** The parts of OpenDroneMap's `opensfm/reconstruction.json` that are used here. */
export interface Reconstruction {
  cameras: Record<string, { width: number; height: number; focal?: number; focal_x?: number }>;
  shots: Record<string, { camera: string; rotation: [number, number, number]; translation: [number, number, number] }>;
}

export function readShots({ cameras, shots }: Reconstruction): OdmShot[] {
  return Object.entries(shots).map(([filename, { camera, rotation, translation }]) => {
    const { width, height, focal, focal_x } = cameras[camera]!;
    // OpenSfM saves where the world's zero is in the camera. Turn that round.
    const position = new Vector3(...translation)
      .applyMatrix4(cameraToEnu(rotation)).negate().toArray();
    return { filename, width, height, focal: (focal ?? focal_x)!, position, rotation };
  });
}

/**
 * What turns places in one reconstruction into the same places in another, going by the photos that
 * both have. Each works out its own zero and north from GPS, so they differ by some centimetres.
 */
export function alignment(from: OdmShot[], to: OdmShot[]): Matrix4 {
  const there = new Map(to.map((shot) => [shot.filename, shot]));
  const pairs = from.flatMap((shot) => {
    const other = there.get(shot.filename);
    return other ? [[shot, other] as const] : [];
  });
  if (pairs.length < 3) throw new Error('The two reconstructions share too few photos');
  const middle = (which: 0 | 1) => pairs
    .reduce((sum, pair) => sum.add(new Vector3(...pair[which].position)), new Vector3())
    .divideScalar(pairs.length);
  const [start, end] = [middle(0), middle(1)];
  const spread = (which: 0 | 1, center: Vector3) =>
    Math.sqrt(pairs.reduce((sum, pair) =>
      sum + new Vector3(...pair[which].position).distanceToSquared(center), 0));

  // Each photo looks the same way in both, so each gives the turn between them.
  const total = pairs.reduce((sum, [a, b]) => {
    const turn = new Quaternion().setFromRotationMatrix(
      cameraToEnu(b.rotation).multiply(cameraToEnu(a.rotation).transpose()));
    const sign = turn.w < 0 ? -1 : 1;
    return sum.set(sum.x + sign * turn.x, sum.y + sign * turn.y, sum.z + sign * turn.z, sum.w + sign * turn.w);
  }, new Quaternion(0, 0, 0, 0)).normalize();
  const scale = spread(1, end) / spread(0, start);
  return new Matrix4().makeTranslation(end)
    .multiply(new Matrix4().makeRotationFromQuaternion(total))
    .multiply(new Matrix4().makeScale(scale, scale, scale))
    .multiply(new Matrix4().makeTranslation(start.negate()));
}

/** World axes from east, north, up. */
export const worldPoint = (east: number, north: number, up: number): [number, number, number] =>
  [east, up, -north];

function cameraToEnu([x, y, z]: OdmShot['rotation']): Matrix4 {
  const axis = new Vector3(x, y, z);
  const angle = axis.length();
  if (angle > 0) axis.divideScalar(angle);
  return new Matrix4().makeRotationAxis(axis, angle).transpose();
}

export function odmQuaternion(rotation: OdmShot['rotation']): Quaternion {
  const enuToWorld = new Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
  return new Quaternion().setFromRotationMatrix(
    enuToWorld.multiply(cameraToEnu(rotation)).multiply(new Matrix4().makeScale(1, -1, -1)));
}

/** Compass bearing, in degrees, that a Three.js camera rotation looks along. */
function bearing(quaternion: Quaternion): number {
  const { x, z } = new Vector3(0, 0, -1).applyQuaternion(quaternion);
  return MathUtils.radToDeg(Math.atan2(x, -z));
}

/**
 * Builds `poses.json` from a reconstruction. Names, thumbnails and flights come from `dji`, the file
 * made from the same photos. `ground` is how high the ground is in the reconstruction. Photos the reconstruction could not place are left out. The full
 * images are the ones with the lens distortion removed, so that they match the model exactly.
 */
export function posesFromOdm(
  shots: OdmShot[], ground: number, dji: PosesFile, orbitFlights: number[],
  towerHeight: number, model: PosesFile['model'],
): PosesFile {
  const byId = new Map(shots.map((shot) => [shot.filename.replace(/\.[^.]+$/, ''), shot]));
  const placed = dji.photos.flatMap((photo) => {
    const shot = byId.get(photo.id);
    if (!shot) return [];
    const [east, north, up] = shot.position;
    return [{
      photo,
      position: worldPoint(east, north, up - ground),
      quaternion: odmQuaternion(shot.rotation),
      vfov: MathUtils.radToDeg(
        2 * Math.atan(shot.height / 2 / (shot.focal * Math.max(shot.width, shot.height)))),
    }];
  });
  const orbits = placed.filter(({ photo }) => orbitFlights.includes(photo.flight));
  return {
    version: 1,
    source: 'odm',
    origin: dji.origin,
    tower: {
      center: nearestPoint(orbits.map(({ position: [x, , z], quaternion }) =>
        ({ from: [x, z], yaw: bearing(quaternion) }))),
      height: towerHeight,
    },
    model,
    photos: placed.map(({ photo, position, quaternion, vfov }) =>
      ({
        ...photo,
        full: `photos-odm/${photo.id}.jpg`,
        original: `photos-full/${photo.id}.jpg`,
        position,
        quaternion: quaternion.toArray(),
        vfov,
      })),
  };
}
