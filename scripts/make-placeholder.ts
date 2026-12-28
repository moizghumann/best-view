/**
 * Writes the made-up tower to public/tower: poses.json, photos/ and thumbs/.
 * Stops if that folder already holds a real tower.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { drawPlaceholder } from '../fixtures/drawPlaceholder.ts';
import { madeUpPoses } from '../fixtures/madeUpTower.ts';
import { towerShape } from '../src/scene/towerShape.ts';

const out = fileURLToPath(new URL('../public/tower/', import.meta.url));
const posesPath = `${out}poses.json`;

const existing = await readFile(posesPath, 'utf8').catch(() => null);
if (existing && JSON.parse(existing).source !== 'made-up') {
  console.error(`${posesPath} holds a real tower. Move it away first if you want the made-up one.`);
  process.exit(1);
}

const poses = madeUpPoses();
const shape = towerShape(poses.tower.height);
await mkdir(`${out}photos`, { recursive: true });
await mkdir(`${out}thumbs`, { recursive: true });
for (const photo of poses.photos) {
  const image = await sharp(Buffer.from(drawPlaceholder(photo, shape, poses.tower.center, 2000)))
    .jpeg({ quality: 82 }).toBuffer();
  await writeFile(out + photo.full, image);
  await sharp(image).resize(400).jpeg({ quality: 80 }).toFile(out + photo.thumb);
}
await writeFile(posesPath, `${JSON.stringify(poses, null, 2)}\n`);
console.log(`Wrote ${poses.photos.length} placeholder photos and poses.json to public/tower`);
