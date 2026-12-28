import { expect, test } from 'vitest';
import { Vector3 } from 'three';
import { describe, side } from '../src/match/words.ts';

const center = new Vector3(10, 0, -5);
const from = (x: number, y: number, z: number) => center.clone().add(new Vector3(x, y, z));

test('north is -z and east is +x', () => {
  expect(side(center, from(0, 0, -9))).toBe('north');
  expect(side(center, from(9, 0, 0))).toBe('east');
  expect(side(center, from(-9, 0, 9))).toBe('south-west');
  expect(side(center, from(-9, 0, -9))).toBe('north-west');
});

test('a spot on the tower is named by its height and the side the photo was taken from', () => {
  expect(describe(from(1, 36.6, 1), center, from(0, 40, 14))).toBe('37 m up the tower, from the south');
  expect(describe(from(1, 0.4, 1), center, from(14, 40, 0))).toBe('The foot of the tower, from the east');
});

test('a spot elsewhere is named by where it lies', () => {
  expect(describe(from(0, 3, -84), center, from(0, 40, 14))).toBe('84 m north of the tower');
});
