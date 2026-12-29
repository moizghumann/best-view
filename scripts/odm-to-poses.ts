/**
 * Reads the reconstruction that scripts/reconstruct.sh made and writes poses-odm.json, tower.ply
 * and surroundings.ply into public/tower, beside the poses.json made from the same photos. Also
 * writes tower.glb and tower-obj.zip when the 3D model is ready, and the photos with the lens
 * distortion removed by scripts/flatten.sh: photos-odm/ 2000 px wide, and photos-full/.
 * Usage: odm-to-poses.ts [project] [points] [around], with the names used in data/odm:
 *   odm-to-poses.ts tower                 everything from one run
 *   odm-to-poses.ts full tower-1 tower    the tower from scripts/tower-points.sh full 1, and what is
 *                                         around it from the first run
 */
import { constants, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { Matrix4, Vector3 } from 'three';
import { alignment, posesFromOdm, readShots, worldPoint, type Reconstruction } from '../src/data/odmPoses.ts';
import { readPly, writePly, type Points } from '../src/data/ply.ts';
import type { PosesFile } from '../src/data/poses.ts';
import { groundAndTop, join, ring, splitCloud } from '../src/data/towerPoints.ts';
import { removeStrays } from '../src/data/strays.ts';
import { convertModel, zipObj } from './model.ts';

const [project = 'tower', points, around = project] = process.argv.slice(2);
const odm = fileURLToPath(new URL(`../data/odm/${project}/`, import.meta.url));
const out = fileURLToPath(new URL('../public/tower/', import.meta.url));
const CLOUD = 'scene_dense_dense_filtered.ply';
const aroundFolder = `${odm}../${around}/`;
const nearFile = `${aroundFolder}opensfm/undistorted/openmvs/${CLOUD}`;
const farFile = `${aroundFolder}surroundings/${CLOUD}`;
const ORBITS = [2, 5, 7];
/**
 * Metres from the tower. The main cloud is the sharper one, but it was made without looking more
 * than 100 m from any photo, so towards that edge it shows things in false places. The second one,
 * from scripts/surroundings.sh, takes over where the main one stops.
 */
const NEAR = existsSync(farFile) ? 50 : 78;
/** How far around the tower its own, finer points go. */
const TOWER = 9;
/** Farther away than this the photos see things too flat to place well. */
const FAR = 400;
const LIMITS = { tower: 15_000_000, surroundings: 5_000_000 };

const dji = JSON.parse(await readFile(`${out}poses.json`, 'utf8')) as PosesFile;
const [reconstruction] = JSON.parse(
  await readFile(`${odm}opensfm/reconstruction.json`, 'utf8')) as Reconstruction[];
const { focal } = JSON.parse(await readFile(`${odm}flat/camera.json`, 'utf8')) as { focal: number };
const shots = readShots(reconstruction!).map((shot) => ({ ...shot, focal }));

async function readCloud(file: string, move?: Matrix4): Promise<Points> {
  const cloud = readPly(await readFile(file));
  const point = new Vector3();
  for (let i = 0; i < cloud.xyz.length; i += 3) {
    point.fromArray(cloud.xyz, i);
    if (move) point.applyMatrix4(move);
    cloud.xyz.set(worldPoint(point.x, point.y, point.z), i);
  }
  return cloud;
}

const { tower: { center } } = posesFromOdm(shots, 0, dji, ORBITS, 1, undefined);
const [other] = JSON.parse(
  await readFile(`${aroundFolder}opensfm/reconstruction.json`, 'utf8')) as Reconstruction[];
const move = around === project ? undefined : alignment(readShots(other!), shots);
const rings = [ring(await readCloud(nearFile, move), center, points ? TOWER : 0, NEAR)];
if (points) rings.push(ring(await readCloud(`${odm}${points}/points.ply`), center, 0, TOWER));
if (existsSync(farFile)) rings.push(ring(await readCloud(farFile, move), center, NEAR, FAR));
const cloud = join(rings);
// Heights are above sea level until the ground is known.
const { ground, top } = groundAndTop(cloud, center);
for (let i = 1; i < cloud.xyz.length; i += 3) cloud.xyz[i]! -= ground;

// scripts/tower-mesh.sh makes a sharper model than OpenDroneMap's own.
const folder = [`${odm}tower-mesh/textured/`, `${odm}odm_texturing/`]
  .find((path) => existsSync(`${path}odm_textured_model_geo.glb`)) ?? '';
const textured = `${folder}odm_textured_model_geo.glb`;
const hasModel = existsSync(textured);
const poses = posesFromOdm(shots, ground, dji, ORBITS, top - ground, {
  tower: 'tower.ply',
  surroundings: 'surroundings.ply',
  ...(hasModel && { mesh: 'tower.glb', download: 'tower-obj.zip' }),
  // Drawn by scripts/clean/export.py, and kept through a new export.
  ...(existsSync(`${out}clean.glb`) && { clean: 'clean.glb', cleanDownload: 'clean-obj.zip' }),
});
if (hasModel) {
  await convertModel(textured, `${out}tower.glb`, ground);
  await zipObj(folder, `${out}tower-obj.zip`);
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
