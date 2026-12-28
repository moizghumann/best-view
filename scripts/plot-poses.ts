/** Draws public/tower/poses.json from above, as data/tower/top-down.png. */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { Vector3 } from 'three';
import { parsePoses } from '../src/data/poses.ts';

const path = (name: string) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const tower = parsePoses(JSON.parse(await readFile(path('public/tower/poses.json'), 'utf8')));

const INK = '#191919', QUIET = '#666666', GRID = '#e8e8e8', SURFACE = '#ffffff';
const COLORS = ['#257de0', '#f47230', '#00b894', INK];
const SIZE = 1000, MARGIN = 70, HEADER = 80;

const flights = [...new Set(tower.photos.map((p) => p.flight))];
const color = (flight: number) => COLORS[flights.indexOf(flight) % COLORS.length]!;
const fromTower = tower.photos.map((p) => p.position.clone().sub(tower.center));
const farthest = Math.max(...fromTower.map((v) => Math.max(Math.abs(v.x), Math.abs(v.z))));
const step = farthest > 40 ? 20 : 5;
const reach = Math.ceil((farthest + step / 4) / step) * step;
const scale = (SIZE / 2 - MARGIN) / reach;
const px = (east: number) => SIZE / 2 + east * scale;
const py = (south: number) => HEADER + SIZE / 2 + south * scale;

const label = (x: number, y: number, text: string, more = '') =>
  `<text x="${x}" y="${y}" fill="${QUIET}" font-size="17" ${more}>${text}</text>`;

const grid: string[] = [];
for (let m = -reach; m <= reach; m += step) {
  grid.push(`<path d="M${px(m)} ${py(-reach)}V${py(reach)}M${px(-reach)} ${py(m)}H${px(reach)}"
    stroke="${GRID}"/>`);
  grid.push(label(px(m), py(reach) + 28, String(m), 'text-anchor="middle"'));
  grid.push(label(px(-reach) - 12, py(m) + 6, String(-m), 'text-anchor="end"'));
}

const dot = (flight: number, at = '') => flight === flights[0]
  ? `<circle ${at} r="11" fill="${SURFACE}" stroke="${color(flight)}" stroke-width="3"/>`
  : `<circle ${at} r="7" fill="${color(flight)}" stroke="${SURFACE}" stroke-width="2"/>`;

const marks = tower.photos.map((p, i) => {
  const at = fromTower[i]!;
  const ahead = new Vector3(0, 0, -1).applyQuaternion(p.quaternion).setY(0).normalize();
  const x = px(at.x), y = py(at.z);
  const turn = (Math.atan2(ahead.z, ahead.x) * 180) / Math.PI;
  // The first flight is drawn larger and open, so it still shows where another flight covers it.
  const length = p.flight === flights[0] ? 62 : 44;
  return `<g transform="translate(${x} ${y}) rotate(${turn})" fill="${color(p.flight)}">
    <path d="M0 0H${length - 10}" stroke="${color(p.flight)}" stroke-width="2"/>
    <path d="M${length} 0l-12 -5v10Z"/>${dot(p.flight)}</g>`;
});

const legend = flights.map((f, i) => {
  const heights = tower.photos.filter((p) => p.flight === f).map((p) => Math.round(p.position.y));
  const low = Math.min(...heights), high = Math.max(...heights);
  const x = MARGIN + 12 + i * 225;
  return `${dot(f, `cx="${x}" cy="84"`)}
    <text x="${x + 20}" y="90" fill="${INK}" font-size="18">Flight ${f}, ${heights.length} photos</text>
    ${label(x + 20, 113, low === high ? `${low} m up` : `${low} to ${high} m up`)}`;
});

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE + HEADER + 20}"
  font-family="Helvetica, Arial, sans-serif">
  <rect width="100%" height="100%" fill="${SURFACE}"/>
  <text x="${MARGIN}" y="42" fill="${INK}" font-size="24" font-weight="600">Where each photo was taken, from above</text>
  ${legend.join('')}${grid.join('')}
  ${label(SIZE / 2, SIZE + HEADER - 4, 'Metres east of the tower', 'text-anchor="middle"')}
  <text transform="translate(18 ${HEADER + SIZE / 2}) rotate(-90)" fill="${QUIET}" font-size="17" text-anchor="middle">Metres north of the tower</text>
  <rect x="${px(0) - 9}" y="${py(0) - 9}" width="18" height="18" fill="none" stroke="${INK}" stroke-width="2.5"/>
  <text x="${px(0)}" y="${py(0) + 32}" fill="${INK}" font-size="17" text-anchor="middle">Tower</text>
  ${marks.join('')}</svg>`;

await sharp(Buffer.from(svg), { density: 144 }).png().toFile(path('data/tower/top-down.png'));
console.log('Wrote data/tower/top-down.png');
