/**
 * Reads the reconstruction that scripts/reconstruct.sh made and writes poses-odm.json, tower.ply
 * and surroundings.ply into public/tower, beside the poses.json made from the same photos. Also
 * writes tower.glb and tower-obj.zip when the 3D model is ready, and the photos with the lens
 * distortion removed by scripts/flatten.sh: photos-odm/ 2000 px wide, and photos-full/.
 * Usage: odm-to-poses.ts [project] [cloud], with the names used in data/odm.
 */
import { constants, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { posesFromOdm, readShots, worldPoint, type Reconstruction } from '../src/data/odmPoses.ts';
import { readPly, writePly, type Points } from '../src/data/ply.ts';
import type { PosesFile } from '../src/data/poses.ts';
import { groundAndTop, join, ring, splitCloud } from '../src/data/towerPoints.ts';
import { removeStrays } from '../src/data/strays.ts';
import { convertModel, zipObj } from './model.ts';

const [project = 'tower', source] = process.argv.slice(2);
const odm = fileURLToPath(new URL(`../data/odm/${project}/`, import.meta.url));
const out = fileURLToPath(new URL('../public/tower/', import.meta.url));
const nearFile = `${odm}${source ?? 'opensfm/undistorted/openmvs/scene_dense_dense_filtered.ply'}`;
const farFile = `${odm}surroundings/scene_dense_dense_filtered.ply`;
const ORBITS = [2, 5, 7];
/**
 * Metres from the tower. The main cloud is the sharper one, but it was made without looking more
 * than 100 m from any photo, so towards that edge it shows things in false places. The second one,
 * from scripts/surroundings.sh, takes over where the main one stops.
 */
const NEAR = existsSync(farFile) ? 50 : 78;
/** Farther away than this the photos see things too flat to place well. */
const FAR = 400;
const LIMITS = { tower: 4_000_000, surroundings: 5_000_000 };

const dji = JSON.parse(await readFile(`${out}poses.json`, 'utf8')) as PosesFile;
const [reconstruction] = JSON.parse(
  await readFile(`${odm}opensfm/reconstruction.json`, 'utf8')) as Reconstruction[];
const { focal } = JSON.parse(await readFile(`${odm}flat/camera.json`, 'utf8')) as { focal: number };
const shots = readShots(reconstruction!).map((shot) => ({ ...shot, focal }));

async function readCloud(file: string): Promise<Points> {
  const cloud = readPly(await readFile(file));
  for (let i = 0; i < cloud.xyz.length; i += 3) {
    cloud.xyz.set(worldPoint(cloud.xyz[i]!, cloud.xyz[i + 1]!, cloud.xyz[i + 2]!), i);
  }
  return cloud;
}

// Heights are above sea level until the ground is known, so place everything once to find it.
const near = await readCloud(nearFile);
const { tower: { center } } = posesFromOdm(shots, 0, dji, ORBITS, 1, undefined);
const { ground, top } = groundAndTop(near, center);
const rings = [ring(near, center, 0, NEAR)];
if (existsSync(farFile)) rings.push(ring(await readCloud(farFile), center, NEAR, FAR));
const cloud = join(rings);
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
const { tower, surroundings } = splitCloud(removeStrays(cloud, center), center, LIMITS);
await writeFile(`${out}tower.ply`, writePly(tower));
await writeFile(`${out}surroundings.ply`, writePly(surroundings));
await writeFile(`${out}poses-odm.json`, `${JSON.stringify(poses, null, 2)}\n`);

await mkdir(`${out}photos-odm`, { recursive: true });
await mkdir(`${out}photos-full`, { recursive: true });
await Promise.all(poses.photos.map(async ({ id, full, original }) => {
  const flat = `${odm}flat/${id}.jpg`;
  await sharp(flat).resize(2000).jpeg({ quality: 84 }).toFile(out + full);
  await copyFile(flat, out + original!, constants.COPYFILE_FICLONE);
}));

console.log(`Placed ${poses.photos.length} photos`);
console.log(`Tower: ${(top - ground).toFixed(1)} m, centre ${center.map((v) => v.toFixed(2)).join(', ')}`);
console.log(`Points: ${cloud.xyz.length / 3} in all, ${tower.xyz.length / 3} kept on the tower, `
  + `${surroundings.xyz.length / 3} kept around it`);
