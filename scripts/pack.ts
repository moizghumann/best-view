/**
 * Turns the reconstruction in public/tower into small files that the viewer can stream: a first,
 * coarse picture of everything, and more points for each part of it, to be loaded when it is
 * looked at. Every point is kept, with its colour. The 3D model and the photos get lighter copies
 * too. Run it after scripts/odm-to-poses.ts, which writes a new poses-odm.json. Until then the
 * viewer reads the large PLY files.
 * Usage: pack.ts [folder]
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { deflateRaw } from 'node:zlib';
import { Vector3 } from 'three';
import { encodeBlocks, LEVELS } from '../src/data/pack.ts';
import { readPly } from '../src/data/ply.ts';
import type { PosesFile } from '../src/data/poses.ts';
import { levelFile, packScan, PARTS, type ScanFile } from '../src/data/scan.ts';
import { drawSheet, lightenModel, lightenPhotos } from './lighten.ts';

const folder = process.argv[2] ?? fileURLToPath(new URL('../public/tower', import.meta.url));
const deflate = promisify(deflateRaw);
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
const small = (bytes: Uint8Array) => deflate(bytes, { level: 9 });

const posesPath = `${folder}/poses-odm.json`;
const poses = JSON.parse(await readFile(posesPath, 'utf8')) as PosesFile;
if (!poses.model) throw new Error(`${posesPath} has no reconstruction to pack`);
const [towerFile, aroundFile] = await Promise.all([
  readFile(`${folder}/${poses.model.tower}`), readFile(`${folder}/${poses.model.surroundings}`)]);

const [x, z] = poses.tower.center;
const { clouds, data, fade, solid } = packScan(
  { tower: readPly(towerFile), surroundings: readPly(aroundFile) }, new Vector3(x, 0, z));

// A new folder for new points, so that a browser never mixes them with old ones it has kept.
const id = createHash('sha256').update(towerFile).update(aroundFile).digest('hex').slice(0, 10);
const out = `${folder}/pack/${id}`;
await mkdir(out, { recursive: true });

const jobs: [name: string, bytes: Uint8Array][] = [];
const first: Uint8Array[] = [];
for (const part of PARTS) {
  clouds[part].tiles.forEach(({ start, count }, tile) => {
    const points = data[part].subarray(start * 4, (start + count) * 4);
    LEVELS.forEach((level, i) => {
      const bytes = encodeBlocks(points, count, level);
      if (i) jobs.push([levelFile(part, tile, i), bytes]); else first.push(bytes);
    });
  });
}
const { file, bits } = solid.pack();
jobs.push(['base.bin', Buffer.concat([...first, bits])]);

let total = 0;
let base = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let job = jobs.pop(); job; job = jobs.pop()) {
    const bytes = await small(job[1]);
    total += bytes.length;
    if (job[0] === 'base.bin') base = bytes.length;
    await writeFile(`${out}/${job[0]}`, bytes);
  }
}));
const round = (_: string, value: unknown) => (typeof value === 'number' ? Number(value.toPrecision(9)) : value);
await writeFile(`${out}/index.json`, JSON.stringify({ version: 1, clouds, fade, solid: file } satisfies ScanFile, round));

poses.model.pack = `pack/${id}/`;
if (poses.model.mesh) {
  const [from, light] = [`${folder}/${poses.model.mesh}`, `pack/${id}/model.glb`];
  await lightenModel(from, `${folder}/${light}`);
  poses.model.light = light;
  console.log(`3D model: ${mb((await stat(from)).size)} is now ${mb((await stat(`${folder}/${light}`)).size)}`);
} else delete poses.model.light;
if (poses.model.clean) {
  const from = `${folder}/${poses.model.clean}`;
  const mark = createHash('sha256').update(await readFile(from)).digest('hex').slice(0, 6);
  const light = `pack/${id}/clean-${mark}.glb`;
  await lightenModel(from, `${folder}/${light}`);
  poses.model.cleanLight = light;
  console.log(`Clean model: ${mb((await stat(from)).size)} is now ${mb((await stat(`${folder}/${light}`)).size)}`);
} else delete poses.model.cleanLight;
await lightenPhotos(folder, poses);
poses.sheet = { file: `pack/${id}/sheet.webp`, ...await drawSheet(folder, poses, `${out}/sheet.webp`) };
await writeFile(posesPath, `${JSON.stringify(poses, null, 2)}\n`);
for (const old of await readdir(`${folder}/pack`)) {
  if (old !== id) await rm(`${folder}/pack/${old}`, { recursive: true });
}

console.log(`${clouds.tower.count + clouds.surroundings.count} points in ${clouds.tower.tiles.length} + ${clouds.surroundings.tiles.length} tiles`);
console.log(`${mb(towerFile.length + aroundFile.length)} is now ${mb(total)}, of which ${mb(base)} for the first picture`);
