import { describe, expect, test } from 'vitest';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { madeUpPoses } from '../fixtures/madeUpTower.ts';
import { parsePoses, type Photo } from '../src/data/poses.ts';
import { judge, measure, otherAngles, pickBest, rate, type View } from '../src/match/picker.ts';
import { spotsIn } from '../src/match/spots.ts';
import { findTarget } from '../src/match/target.ts';
import { solidOf } from '../src/data/scan.ts';
import { sketchTower } from '../src/scene/sketch.ts';

const tower = parsePoses(madeUpPoses());
const solid = solidOf(sketchTower(tower.center, tower.height), tower.center);
const forward = (q: Quaternion) => new Vector3(0, 0, -1).applyQuaternion(q);
const targetFrom = (position: Vector3, direction: Vector3) =>
  findTarget(position, direction, solid, tower.center, tower.height);

const cells = solid.towerCells(1);
/** A view from `position` that looks at `at`, shaped like the photos. */
const viewFrom = (position: Vector3, at: Vector3, vfov = 0.81): View => ({
  position, vfov, aspect: 1.5,
  quaternion: new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(position, at, new Vector3(0, 1, 0))),
});
/** Judges the photos of the made-up tower. */
const judged = (view: View, target: Vector3) => judge(tower.photos, view, target, spotsIn(view, cells, tower.center));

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
    expect(pickBest(judged(p, target))).toBe(p);
  });

test('a photo facing away is never chosen, even when it is the closest', () => {
  const target = new Vector3(0, 10, 0);
  const view = viewFrom(new Vector3(0, 10, 20), target);
  const away = photo('away', new Vector3(0, 10, 19.9), new Vector3(0, 10, 60));
  const facing = photo('facing', new Vector3(9, 10, 24), target);
  expect(judge([away], view, target, [])[0]!.score).toBe(0);
  expect(pickBest(judge([away, facing], view, target, []))).toBe(facing);
  expect(pickBest(judge([away], view, target, []))).toBeNull();
});

test('a photo that shows all of the view wins over a closer one that cuts half of it off', () => {
  const at = new Vector3(0, 10, 0);
  const view = viewFrom(new Vector3(0, 10, 20), at);
  const spots = [4, 6, 8, 10, 12, 14, 16].map((y) => ({ at: new Vector3(0, y, 0), weight: 1 }));
  const half = photo('half', new Vector3(3, 10, 20), new Vector3(0, 3.5, 0));
  const whole = photo('whole', new Vector3(6.5, 10, 19), at);
  expect(pickBest(judge([half, whole], view, at, spots))).toBe(whole);
  expect(pickBest(judge([half], view, at, spots))).toBe(half);
});

test('rates the best photo 1, worse ones lower, and ones that miss the target 0', () => {
  const target = new Vector3(0, 10, 0);
  const view = viewFrom(new Vector3(0, 10, 20), target);
  const same = photo('same', view.position, target);
  const aside = photo('aside', new Vector3(9, 10, 18), target);
  const away = photo('away', view.position, new Vector3(0, 10, 60));
  const [best, worse, none] = rate(judge([same, aside, away], view, target, []));
  expect(best).toBe(1);
  expect(worse).toBeGreaterThan(0);
  expect(worse).toBeLessThan(1);
  expect(none).toBe(0);
  expect(rate(judge([away], view, target, []))).toEqual([0]);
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
    const near = judge([a, b], viewFrom(at(5.5), target), target, []);
    expect(pickBest(near)).toBe(b);
    expect(pickBest(near, a)).toBe(a);
  });

  test('switches when the other is clearly better', () => {
    expect(pickBest(judge([a, b], viewFrom(at(9), target), target, []), a)).toBe(b);
  });

  test('drops the current photo when it no longer shows the target', () => {
    const lost = photo('lost', at(0), new Vector3(60, 10, 0));
    expect(pickBest(judge([lost, b], viewFrom(at(1), target), target, []), lost)).toBe(b);
  });
});

/** 2,000 views from all round the tower, near and far, high and low. */
function* randomViews(): Generator<[View, Vector3]> {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 2000; i++) {
    const angle = random() * 2 * Math.PI;
    const radius = 8 + random() * 60;
    const position = new Vector3(
      tower.center.x + radius * Math.cos(angle), 2 + random() * 55,
      tower.center.z + radius * Math.sin(angle));
    const aim = tower.center.clone().setY(random() * tower.height);
    yield [viewFrom(position, aim), targetFrom(position, aim.clone().sub(position).normalize())!];
  }
}

test('over 2,000 random views the photo shows the middle of the view, unless another shows far more', () => {
  let chosen = 0;
  for (const [view, target] of randomViews()) {
    const all = judged(view, target);
    const best = all.find(({ photo }) => photo === pickBest(all));
    if (!best) continue;
    chosen++;
    if (best.inPhoto) continue;
    for (const other of all) {
      if (other.inPhoto && other.angle < 75) expect(other.score).toBeLessThanOrEqual(best.score);
    }
  }
  expect(chosen).toBeGreaterThan(1500);
});

test('a view a little to the side of another gets a photo that is just as good', () => {
  for (const [view, target] of randomViews()) {
    const photo = pickBest(judged(view, target));
    if (!photo) continue;
    const near = { ...view, position: view.position.clone().add(new Vector3(0.02, 0.02, 0.02)) };
    const all = judged(near, target);
    const best = Math.max(...all.filter(({ angle }) => angle <= 75).map(({ score }) => score));
    if (best < 1e-3) continue;                             // no photo comes near this view
    expect(all.find((each) => each.photo === photo)!.score).toBeGreaterThan(best * 0.9);
  }
});

test('one slow orbit never switches back to a photo it has just left', () => {
  const history: string[] = [];
  let current: Photo | null = null;
  for (let degrees = 0; degrees < 360; degrees += 0.25) {
    const a = (degrees * Math.PI) / 180;
    const position = tower.center.clone()
      .add(new Vector3(35 * Math.cos(a), 24, 35 * Math.sin(a)));
    const aim = tower.center.clone().setY(21).sub(position).normalize();
    current = pickBest(judged(viewFrom(position, tower.center.clone().setY(21)), targetFrom(position, aim)!), current);
    expect(current).not.toBeNull();
    if (history.at(-1) !== current!.id) history.push(current!.id);
  }
  const returns = history.filter((id, i) => i > 1 && history[i - 2] === id);
  expect(returns).toEqual([]);
});

test('other angles all show the target, and none is close to another', () => {
  const position = tower.center.clone().add(new Vector3(30, 24, 0));
  const view = viewFrom(position, tower.center.clone().setY(21));
  const target = targetFrom(position, tower.center.clone().setY(21).sub(position).normalize())!;
  const shown = pickBest(judged(view, target))!;
  const others = otherAngles(judged(view, target), target, shown, 4);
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
  const view = viewFrom(new Vector3(0, 10, 20), target);
  const [behind, beside] = [photo('behind', new Vector3(0, 10, -20), target), photo('beside', new Vector3(20, 10, 0), target)];
  expect(pickBest(judge([behind, beside], view, target, []))).toBeNull();
  expect(otherAngles(judge([behind, beside], view, target, []), target, null, 4)).toEqual([beside, behind]);
});

test('a view from far round still gets as many other angles as asked for', () => {
  const target = new Vector3(0, 10, 0);
  const view = viewFrom(new Vector3(0, 10, 20), target);
  const round = [0, 20, 100, 140, 180].map((deg) => {
    const turn = deg * Math.PI / 180;
    return photo(String(deg), new Vector3(Math.sin(turn) * 20, 10, Math.cos(turn) * 20), target);
  });
  expect(otherAngles(judge(round, view, target, []), target, round[0]!, 4).map((p) => p.id)).toEqual(['20', '100', '140', '180']);
});
