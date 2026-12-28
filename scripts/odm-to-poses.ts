/**
 * Reads the reconstruction that scripts/reconstruct.sh made and writes poses-odm.json, tower.ply
 * and surroundings.ply into public/tower, beside the poses.json made from the same photos. Also
 * writes tower.glb and tower-obj.zip when the 3D model is ready, and photos-odm/: the photos with the lens distortion removed, 2000 px wide.
 * Usage: odm-to-poses.ts [project] [cloud], with the names used in data/odm.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { posesFromOdm, readShots, worldPoint, type Reconstruction } from '../src/data/odmPoses.ts';
import { readPly, writePly } from '../src/data/ply.ts';
import type { PosesFile } from '../src/data/poses.ts';
import { groundAndTop, splitCloud } from '../src/data/towerPoints.ts';
import { convertModel, zipObj } from './model.ts';

const [project = 'tower', source = 'opensfm/undistorted/openmvs/scene_dense_dense_filtered.ply'] =
  process.argv.slice(2);
const odm = fileURLToPath(new URL(`../data/odm/${project}/`, import.meta.url));
const out = fileURLToPath(new URL('../public/tower/', import.meta.url));
const ORBITS = [2, 5, 7];
/** Metres from the tower. Farther away the photos see things too flat to place well. */
const REACH = 250;
const LIMITS = { tower: 2_500_000, surroundings: 3_000_000 };

const dji = JSON.parse(await readFile(`${out}poses.json`, 'utf8')) as PosesFile;
const [reconstruction] = JSON.parse(
  await readFile(`${odm}opensfm/reconstruction.json`, 'utf8')) as Reconstruction[];
const shots = readShots(reconstruction!);

const cloud = readPly(await readFile(`${odm}${source}`));
for (let i = 0; i < cloud.xyz.length; i += 3) {
  cloud.xyz.set(worldPoint(cloud.xyz[i]!, cloud.xyz[i + 1]!, cloud.xyz[i + 2]!), i);
}

// Heights are above sea level until the ground is known, so place everything once to find it.
const { tower: { center } } = posesFromOdm(shots, 0, dji, ORBITS, 1, undefined);
const { ground, top } = groundAndTop(cloud, center);
for (let i = 1; i < cloud.xyz.length; i += 3) cloud.xyz[i]! -= ground;

const textured = `${odm}odm_texturing/odm_textured_model_geo.glb`;
const hasModel = existsSync(textured);
const poses = posesFromOdm(shots, ground, dji, ORBITS, top - ground, {
  tower: 'tower.ply',
  surroundings: 'surroundings.ply',
  ...(hasModel && { mesh: 'tower.glb', download: 'tower-obj.zip' }),
});
if (hasModel) {
  await convertModel(textured, `${out}tower.glb`, ground);
  await zipObj(`${odm}odm_texturing/`, `${out}tower-obj.zip`);
}
const { tower, surroundings } = splitCloud(cloud, center, REACH, LIMITS);
await writeFile(`${out}tower.ply`, writePly(tower));
await writeFile(`${out}surroundings.ply`, writePly(surroundings));
await writeFile(`${out}poses-odm.json`, `${JSON.stringify(poses, null, 2)}\n`);

await mkdir(`${out}photos-odm`, { recursive: true });
await Promise.all(poses.photos.map(({ id, full }) =>
  sharp(`${odm}opensfm/undistorted/images/${id}.JPG.tif`)
    .resize(2000).jpeg({ quality: 84 }).toFile(out + full)));

console.log(`Placed ${poses.photos.length} photos`);
console.log(`Tower: ${(top - ground).toFixed(1)} m, centre ${center.map((v) => v.toFixed(2)).join(', ')}`);
console.log(`Points: ${cloud.xyz.length / 3} in all, ${tower.xyz.length / 3} kept on the tower, `
  + `${surroundings.xyz.length / 3} kept around it`);
