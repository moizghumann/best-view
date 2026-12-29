import { expect, test } from 'vitest';
import { MathUtils } from 'three';
import { djiQuaternion } from '../src/data/dji.ts';
import { parsePoses, photoRoll, towerFileUrl } from '../src/data/poses.ts';
import { madeUpPoses } from '../fixtures/madeUpTower.ts';

const valid = () => JSON.parse(JSON.stringify(madeUpPoses()));

test('reads every photo in a valid file', () => {
  const raw = valid();
  const tower = parsePoses(raw);
  expect(tower.photos).toHaveLength(raw.photos.length);
  expect(tower.photos[0]!.id).toBe(raw.photos[0].id);
  expect(tower.photos[0]!.position.toArray()).toEqual(raw.photos[0].position);
});

test('turns the field of view into radians', () => {
  const raw = valid();
  raw.photos[0].vfov = 90;
  expect(parsePoses(raw).photos[0]!.vfov).toBeCloseTo(Math.PI / 2);
});

test('names the photo and field that is wrong', () => {
  const raw = valid();
  raw.photos[3].quaternion = [0, 0, 0];
  expect(() => parsePoses(raw)).toThrow(`${raw.photos[3].id}: quaternion`);
});

test('refuses a version it does not know', () => {
  expect(() => parsePoses({ ...valid(), version: 2 })).toThrow('version 2');
});

test('refuses a file with no photos', () => {
  expect(() => parsePoses({ ...valid(), photos: [] })).toThrow('no photos');
});

test('image paths hang off the base URL, with or without a trailing slash', () => {
  expect(towerFileUrl('/tower', 'thumbs/a.jpg')).toBe('/tower/thumbs/a.jpg');
  expect(towerFileUrl('https://cdn.example.com/t1/', 'photos/a.jpg'))
    .toBe('https://cdn.example.com/t1/photos/a.jpg');
});

test('roll is how far a photo leans, whichever way it looks', () => {
  const photo = parsePoses(valid()).photos[0]!;
  photo.quaternion.copy(djiQuaternion(130, -40, 0));
  expect(photoRoll(photo)).toBeCloseTo(0);
  photo.quaternion.copy(djiQuaternion(130, -40, 5));
  expect(photoRoll(photo)).toBeCloseTo(MathUtils.degToRad(5));
});

test('takes the outline of the clean model only when it covers every metre', () => {
  const raw = valid();
  const model = { tower: 'tower.ply', surroundings: 'surroundings.ply', clean: 'clean.glb' };
  raw.model = { ...model, cleanReach: new Array(72).fill(1) };
  expect(parsePoses(raw).model!.cleanReach).toHaveLength(72);
  raw.model = { ...model, cleanReach: [1, 2] };
  expect(() => parsePoses(raw)).toThrow('clean model reach');
});
