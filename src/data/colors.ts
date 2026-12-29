import type { Points } from './ply.ts';

/** Slots to file points under, by where they are. More slots, fewer strangers in each. */
const SLOTS = 1 << 24;
/** Neighbours to ask, at most. */
const MOST = 24;
/** With fewer neighbours than this a point keeps its colour. */
const LEAST = 5;
/** A colour may be anything between these shares of its neighbours' colours. */
const [LOW, HIGH] = [0.3, 0.7];

/**
 * Evens out points whose colour is unlike everything around them. On thin steel some points took
 * the colour of what lies behind it, or of a glint. A point that agrees with its neighbours within
 * `reach` metres is left as it is, so edges and markings stay sharp.
 */
export function steadyColors({ xyz, rgb }: Points, reach: number): Points {
  const count = xyz.length / 3;
  const cell = (i: number, a: number) => Math.floor(xyz[i * 3 + a]! / reach);
  const slot = (x: number, y: number, z: number) =>
    ((Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) >>> 0) % SLOTS;

  const starts = new Uint32Array(SLOTS + 1);
  const slots = new Uint32Array(count);
  for (let i = 0; i < count; i++) starts[(slots[i] = slot(cell(i, 0), cell(i, 1), cell(i, 2))) + 1]!++;
  for (let s = 0; s < SLOTS; s++) starts[s + 1]! += starts[s]!;
  const next = starts.slice();
  const filed = new Uint32Array(count);
  for (let i = 0; i < count; i++) filed[next[slots[i]!]!++] = i;

  const steady = new Uint8Array(rgb.length);
  const near = [new Uint8Array(MOST), new Uint8Array(MOST), new Uint8Array(MOST)] as const;
  /** Puts a neighbour's colour in its place, in order. */
  const file = (list: Uint8Array, value: number, found: number) => {
    let at = found;
    while (at > 0 && list[at - 1]! > value) { list[at] = list[at - 1]!; at--; }
    list[at] = value;
  };

  // Points of one cell have the same candidates around them, so these are gathered once a cell.
  const here: number[] = [];
  let spots = new Float32Array(4096 * 3);
  let colors = new Uint8Array(4096 * 3);
  const done = new Uint8Array(count);
  for (let s = 0; s < SLOTS; s++) {
    for (let head = starts[s]!; head < starts[s + 1]!; head++) {
      const lead = filed[head]!;
      if (done[lead]) continue;
      const [x, y, z] = [cell(lead, 0), cell(lead, 1), cell(lead, 2)];
      here.length = 0;
      for (let k = head; k < starts[s + 1]!; k++) {
        const i = filed[k]!;
        if (cell(i, 0) === x && cell(i, 1) === y && cell(i, 2) === z) { here.push(i); done[i] = 1; }
      }
      let total = 0;
      for (let n = 0; n < 27; n++) {
        // Starts with the cell itself, so that the nearest are asked first.
        const at = (n + 13) % 27;
        const other = slot(x + at % 3 - 1, y + (at / 3 | 0) % 3 - 1, z + (at / 9 | 0) - 1);
        // Where points are dense, some of those further off will do.
        const [from, to] = [starts[other]!, starts[other + 1]!];
        const skip = Math.max(1, Math.floor((to - from) / 48));
        for (let k = from; k < to; k += skip) {
          if (total * 3 === spots.length) {
            [spots, colors] = [new Float32Array([...spots, ...spots]), new Uint8Array([...colors, ...colors])];
          }
          const j = filed[k]! * 3;
          for (let a = 0; a < 3; a++) {
            spots[total * 3 + a] = xyz[j + a]!;
            colors[total * 3 + a] = rgb[j + a]!;
          }
          total++;
        }
      }
      for (const i of here) {
        const px = xyz[i * 3]!;
        const py = xyz[i * 3 + 1]!;
        const pz = xyz[i * 3 + 2]!;
        let found = 0;
        for (let j = 0; j < total * 3 && found < MOST; j += 3) {
          const dx = spots[j]! - px;
          const dy = spots[j + 1]! - py;
          const dz = spots[j + 2]! - pz;
          if (dx * dx + dy * dy + dz * dz > reach * reach) continue;
          for (let c = 0; c < 3; c++) file(near[c]!, colors[j + c]!, found);
          found++;
        }
        for (let c = 0; c < 3; c++) {
          const own = rgb[i * 3 + c]!;
          steady[i * 3 + c] = found < LEAST ? own
            : Math.min(Math.max(own, near[c]![Math.floor((found - 1) * LOW)]!), near[c]![Math.ceil((found - 1) * HIGH)]!);
        }
      }
    }
  }
  return { xyz, rgb: steady };
}
