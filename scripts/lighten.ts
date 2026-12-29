import { mkdir, stat, utimes } from 'node:fs/promises';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import type { PosesFile } from '../src/data/poses.ts';

/** Pixels across the photos beside the main one, on a sharp screen. */
const MID_WIDTH = 960;
/** One picture that holds every photo, for the cards in the 3D view. */
const CARD = { width: 192, height: 128 };
const COLUMNS = 20;

const age = (path: string) => stat(path).then(({ mtimeMs }) => mtimeMs, () => 0);

/** Runs a job for each item, a few at a time. */
export async function each<T>(items: T[], work: (item: T, at: number) => Promise<void>, atOnce = 8) {
  let next = 0;
  await Promise.all(Array.from({ length: atOnce }, async () => {
    while (next < items.length) {
      const at = next++;
      await work(items[at]!, at);
    }
  }));
}

/** The same triangles and textures in a fraction of the bytes. Positions stay within 2 mm. */
export async function lightenModel(from: string, to: string): Promise<void> {
  await MeshoptEncoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const model = await io.read(from);
  await each(model.getRoot().listTextures(), async (texture) => {
    texture.setImage(await sharp(texture.getImage()!).webp({ quality: 86, effort: 5 }).toBuffer()).setMimeType('image/webp');
  });
  await model.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 16, quantizeTexcoord: 16 }));
  await io.write(to, model);
}

/** Makes the middle size of each photo that has changed. */
export async function lightenPhotos(folder: string, poses: PosesFile): Promise<void> {
  await mkdir(`${folder}/mid`, { recursive: true });
  await each(poses.photos, async (photo) => {
    const [from, to] = [`${folder}/${photo.full}`, `mid/${photo.id}.webp`];
    const made = await age(from);
    if (made !== await age(`${folder}/${to}`)) {
      await sharp(from).resize(MID_WIDTH).webp({ quality: 82, effort: 5 }).toFile(`${folder}/${to}`);
      const at = new Date(made);
      await utimes(`${folder}/${to}`, at, at);
    }
    photo.mid = to;
  });
}

/** Puts a small copy of every photo into one picture, row by row. */
export async function drawSheet(folder: string, poses: PosesFile, to: string): Promise<{ columns: number; rows: number }> {
  const rows = Math.ceil(poses.photos.length / COLUMNS);
  const cards: { input: Buffer; left: number; top: number }[] = [];
  await each(poses.photos, async (photo, i) => {
    cards.push({
      input: await sharp(`${folder}/${photo.full}`).resize({ ...CARD, fit: 'fill' }).toBuffer(),
      left: i % COLUMNS * CARD.width, top: Math.floor(i / COLUMNS) * CARD.height,
    });
  });
  await sharp({ create: { width: COLUMNS * CARD.width, height: rows * CARD.height, channels: 3, background: '#282828' } })
    .composite(cards).webp({ quality: 80, effort: 5 }).toFile(to);
  return { columns: COLUMNS, rows };
}
