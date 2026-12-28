import { expect, test } from 'vitest';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { madeUpPoses } from '../fixtures/madeUpTower.ts';
import { alignment, odmQuaternion, posesFromOdm, readShots, type OdmShot, type Reconstruction } from '../src/data/odmPoses.ts';
import { parsePoses } from '../src/data/poses.ts';

const looks = (rotation: OdmShot['rotation'], axis: Vector3) =>
  axis.applyQuaternion(odmQuaternion(rotation)).toArray().map((v) => Math.round(v * 1e6) / 1e6 + 0);
const FORWARD = () => new Vector3(0, 0, -1);
const UP = () => new Vector3(0, 1, 0);

test('no rotation is a camera looking straight up, with south at the top', () => {
  // OpenSfM camera axes equal to the world's: z forward is up, y down is north.
  expect(looks([0, 0, 0], FORWARD())).toEqual([0, 1, 0]);
  expect(looks([0, 0, 0], UP())).toEqual([0, 0, 1]);
});

test('a level camera looking north', () => {
  expect(looks([Math.PI / 2, 0, 0], FORWARD())).toEqual([0, 0, -1]);
  expect(looks([Math.PI / 2, 0, 0], UP())).toEqual([0, 1, 0]);
});

test('a camera looking straight down, with north at the top', () => {
  expect(looks([Math.PI, 0, 0], FORWARD())).toEqual([0, -1, 0]);
  expect(looks([Math.PI, 0, 0], UP())).toEqual([0, 0, -1]);
});

/** Writes known world poses the way OpenDroneMap does, by the inverse of the plan's formula. */
const GROUND = 130;
const NAME = 'dji l1d-20c';
function asOdm(photos: ReturnType<typeof madeUpPoses>['photos']): OdmShot[] {
  const made: Reconstruction = { cameras: { [NAME]: { width: 5472, height: 3648, focal_x: 0.7776 } }, shots: {} };
  for (const { id, position: [x, y, z], quaternion } of photos) {
    const worldToCamera = new Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1)
      .multiply(new Matrix4().makeRotationFromQuaternion(new Quaternion().fromArray(quaternion)))
      .multiply(new Matrix4().makeScale(1, -1, -1)).transpose();
    const q = new Quaternion().setFromRotationMatrix(worldToCamera);
    made.shots[`${id}.JPG`] = {
      camera: NAME,
      rotation: new Vector3(q.x, q.y, q.z).normalize().multiplyScalar(2 * Math.acos(q.w)).toArray(),
      translation: new Vector3(x, -z, y + GROUND).applyMatrix4(worldToCamera).negate().toArray(),
    };
  }
  return readShots(made);
}

test('camera positions, rotations and the tower survive the trip through OpenDroneMap', () => {
  const dji = madeUpPoses();
  const odm = posesFromOdm(asOdm(dji.photos), GROUND, dji, [1, 2], 45, undefined);
  const [want, got] = [parsePoses(dji), parsePoses(odm)];
  got.photos.forEach((photo, i) => {
    expect(photo.position.distanceTo(want.photos[i]!.position)).toBeLessThan(1e-6);
    expect(photo.quaternion.angleTo(want.photos[i]!.quaternion)).toBeLessThan(1e-6);
  });
  expect(got.center.distanceTo(want.center)).toBeLessThan(0.05);
  expect(odm.photos[0]!.vfov).toBeCloseTo(46.4, 1);
});

test('a photo that could not be placed is left out', () => {
  const dji = madeUpPoses();
  const odm = posesFromOdm(asOdm(dji.photos.slice(3)), GROUND, dji, [1, 2], 45, undefined);
  expect(odm.photos).toHaveLength(dji.photos.length - 3);
  expect(odm.photos[0]!.id).toBe(dji.photos[3]!.id);
});

test('the same place in two reconstructions, from the photos they share', () => {
  const to = asOdm(madeUpPoses().photos);
  // The other one is turned by 3 degrees, a little larger, and starts from another zero.
  const turn = new Quaternion().setFromAxisAngle(new Vector3(1, 2, 3).normalize(), 0.05);
  const place = (p: Vector3) => p.applyQuaternion(turn).multiplyScalar(1.02).add(new Vector3(5, -8, 2));
  const from = to.slice(3).map((shot) => {
    const q = new Quaternion().setFromAxisAngle(
      new Vector3(...shot.rotation).normalize(), Math.hypot(...shot.rotation)).multiply(turn.clone().invert());
    const angle = 2 * Math.acos(q.w);
    return {
      ...shot,
      position: place(new Vector3(...shot.position)).toArray(),
      rotation: new Vector3(q.x, q.y, q.z).normalize().multiplyScalar(angle).toArray(),
    };
  });
  const back = place(new Vector3(10, 20, 30)).applyMatrix4(alignment(from, to));
  expect(back.distanceTo(new Vector3(10, 20, 30))).toBeLessThan(1e-6);
});
