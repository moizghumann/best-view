import { describe, expect, test } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { madeUpPoses } from '../fixtures/madeUpTower.ts';
import { parsePoses, type Photo } from '../src/data/poses.ts';
import { measure, otherAngles, pickBest, rate, scorePhoto } from '../src/match/picker.ts';
import { findTarget } from '../src/match/target.ts';
import { solidOf } from '../src/data/scan.ts';
import { sketchTower } from '../src/scene/sketch.ts';

const tower = parsePoses(madeUpPoses());
const solid = solidOf(sketchTower(tower.center, tower.height), tower.center);
const forward = (q: Quaternion) => new Vector3(0, 0, -1).applyQuaternion(q);
const targetFrom = (position: Vector3, direction: Vector3) =>
  findTarget(position, direction, solid, tower.center, tower.height);

/** A photo at `position` that looks at `at`. */
function photo(id: string, position: Vector3, at: Vector3): Photo {
  return {
    id, full: '', thumb: '', mid: '', original: null, flight: 1, position, vfov: 0.81, aspect: 1.5,
    quaternion: new Quaternion().setFromUnitVectors(
      new Vector3(0, 0, -1), at.clone().sub(position).normalize()),
  };
}

test.each(tower.photos.map((p) => [p.id, p] as const))(
  'standing where %s was taken gives back that photo', (_, p) => {
    const target = targetFrom(p.position, forward(p.quaternion))!;
    expect(pickBest(tower.photos, p, target)).toBe(p);
  });

test('a photo facing away is never chosen, even when it is the closest', () => {
  const target = new Vector3(0, 10, 0);
  const view = { position: new Vector3(0, 10, 20), vfov: 0.81 };
  const away = photo('away', new Vector3(0, 10, 19.9), new Vector3(0, 10, 60));
  const facing = photo('facing', new Vector3(9, 10, 24), target);
  expect(scorePhoto(away, view, target)).toBe(Infinity);
  expect(pickBest([away, facing], view, target)).toBe(facing);
  expect(pickBest([away], view, target)).toBeNull();
});

test('rates the best photo 1, worse ones lower, and ones that miss the target 0', () => {
  const target = new Vector3(0, 10, 0);
  const view = { position: new Vector3(0, 10, 20), vfov: 0.81 };
  const same = photo('same', view.position, target);
  const aside = photo('aside', new Vector3(9, 10, 18), target);
  const away = photo('away', view.position, new Vector3(0, 10, 60));
  const [best, worse, none] = rate([same, aside, away], view, target);
  expect(best).toBe(1);
  expect(worse).toBeGreaterThan(0);
  expect(worse).toBeLessThan(1);
  expect(none).toBe(0);
  expect(rate([away], view, target)).toEqual([0]);
  // With something in front of the best photo, the other comes closer to it.
  expect(rate([same, aside], view, target, (p) => p === same)[1]).toBeGreaterThan(worse!);
});

describe('switching', () => {
  const target = new Vector3(0, 10, 0);
  const at = (degrees: number) => {
    const a = (degrees * Math.PI) / 180;
    return new Vector3(20 * Math.sin(a), 10, 20 * Math.cos(a));
  };
  const a = photo('a', at(0), target);
  const b = photo('b', at(10), target);

  test('keeps the current photo when the other is only slightly better', () => {
    const view = { position: at(5.5), vfov: 0.81 };
    expect(pickBest([a, b], view, target)).toBe(b);
    expect(pickBest([a, b], view, target, a)).toBe(a);
  });

  test('switches when the other is clearly better', () => {
    expect(pickBest([a, b], { position: at(9), vfov: 0.81 }, target, a)).toBe(b);
  });

  test('drops the current photo when it no longer shows the target', () => {
    const lost = photo('lost', at(0), new Vector3(60, 10, 0));
    expect(pickBest([lost, b], { position: at(1), vfov: 0.81 }, target, lost)).toBe(b);
  });
});

test('over 2,000 random views the chosen photo always has the target in frame', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let chosen = 0;
  for (let i = 0; i < 2000; i++) {
    const angle = random() * 2 * Math.PI;
    const radius = 8 + random() * 60;
    const position = new Vector3(
      tower.center.x + radius * Math.cos(angle), 2 + random() * 55,
      tower.center.z + radius * Math.sin(angle));
    const aim = tower.center.clone().setY(random() * tower.height);
    const target = targetFrom(position, aim.sub(position).normalize())!;
    const best = pickBest(tower.photos, { position, vfov: 0.81 }, target);
    if (!best) continue;
    chosen++;
    const { x, y } = measure(best, { position, vfov: 0.81 }, target).inPhoto!;
    expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThanOrEqual(0.9);
  }
  expect(chosen).toBeGreaterThan(1200);
});

test('one slow orbit never switches back to a photo it has just left', () => {
  const history: string[] = [];
  let current: Photo | null = null;
  for (let degrees = 0; degrees < 360; degrees += 0.25) {
    const a = (degrees * Math.PI) / 180;
    const position = tower.center.clone()
      .add(new Vector3(35 * Math.cos(a), 24, 35 * Math.sin(a)));
    const aim = tower.center.clone().setY(21).sub(position).normalize();
    current = pickBest(tower.photos, { position, vfov: 0.81 }, targetFrom(position, aim)!, current);
    expect(current).not.toBeNull();
    if (history.at(-1) !== current!.id) history.push(current!.id);
  }
  const returns = history.filter((id, i) => i > 1 && history[i - 2] === id);
  expect(returns).toEqual([]);
});

test('other angles all show the target, and none is close to another', () => {
  const position = tower.center.clone().add(new Vector3(30, 24, 0));
  const view = { position, vfov: 0.81 };
  const target = targetFrom(position, tower.center.clone().setY(21).sub(position).normalize())!;
  const shown = pickBest(tower.photos, view, target)!;
  const others = otherAngles(tower.photos, view, target, shown, 4);
  expect(others.length).toBeGreaterThan(1);
  for (const [i, a] of [shown, ...others].entries()) {
    expect(measure(a, view, target).inPhoto).not.toBeNull();
    for (const b of others.slice(i)) {
      if (a !== b) {
        expect(a.position.clone().sub(target).angleTo(b.position.clone().sub(target))).toBeGreaterThan(0.24);
      }
    }
  }
});

test('with no photo from the side of the view, the closest ones from other sides are offered', () => {
  const target = new Vector3(0, 10, 0);
  const view = { position: new Vector3(0, 10, 20), vfov: 0.81 };
  const [behind, beside] = [photo('behind', new Vector3(0, 10, -20), target), photo('beside', new Vector3(20, 10, 0), target)];
  expect(pickBest([behind, beside], view, target)).toBeNull();
  expect(otherAngles([behind, beside], view, target, null, 4)).toEqual([beside, behind]);
});

test('a view from far round still gets as many other angles as asked for', () => {
  const target = new Vector3(0, 10, 0);
  const view = { position: new Vector3(0, 10, 20), vfov: 0.81 };
  const round = [0, 20, 100, 140, 180].map((deg) => {
    const turn = deg * Math.PI / 180;
    return photo(String(deg), new Vector3(Math.sin(turn) * 20, 10, Math.cos(turn) * 20), target);
  });
  expect(otherAngles(round, view, target, round[0]!, 4).map((p) => p.id)).toEqual(['20', '100', '140', '180']);
});
