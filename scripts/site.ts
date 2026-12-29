/**
 * Puts the viewer and the tower files it streams in site/, ready for a static host that takes no
 * file over 25 MB. Run `npm run pack` first. Files the browser never asks for stay out.
 *
 * The full-size photos go in as WebP when public/tower/photos-web has them. The scanned model
 * goes in only when there is no clean one.
 */
import { copyFile, link, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { build } from 'vite';
import type { PosesFile } from '../src/data/poses.ts';
import { outline } from '../src/scene/mesh.ts';
import { splitModel } from './split-model.ts';

const LARGEST = 25 * 1024 * 1024;
const root = fileURLToPath(new URL('..', import.meta.url));
const [from, site] = [join(root, 'public/tower'), join(root, 'site')];

const poses = JSON.parse(await readFile(join(from, 'poses-odm.json'), 'utf8')) as PosesFile;
const { model, sheet } = poses;
if (!model?.pack || !model.light) throw new Error('Run "npm run pack" first.');

await rm(site, { recursive: true, force: true });
await build({ root, build: { outDir: site, copyPublicDir: false } });

const has = (name: string) => stat(join(from, name)).then(() => true, () => false);
/** Links a file in, or copies it when it is on another disk. */
async function add(name: string) {
  const [source, to] = [join(from, name), join(site, 'tower', name)];
  await mkdir(dirname(to), { recursive: true });
  await link(source, to).catch(() => copyFile(source, to));
}

for (const name of await readdir(join(from, model.pack))) {
  if (/\.(bin|json)$/.test(name)) await add(`${model.pack}${name}`);
}
if (sheet) await add(sheet.file);
if (model.cleanLight) await add(model.cleanLight);
if (model.cleanDownload) await add(model.cleanDownload);
if (model.cleanLight) {
  // Working the outline out in the page would hold it up for a tenth of a second.
  const { buffer } = new Uint8Array(await readFile(join(from, model.cleanLight)));
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buffer, '');
  const [x, z] = poses.tower.center;
  model.cleanReach = outline(scene, new Vector3(x, 0, z));
  // The viewer shows the clean model, so the scanned one stays home.
  delete model.mesh;
  delete model.light;
} else if ((await stat(join(from, model.light))).size > LARGEST) {
  const name = model.light.replace(/\.glb$/, '.gltf');
  for (const [part, data] of splitModel(await readFile(join(from, model.light)), name.split('/').at(-1)!)) {
    await writeFile(join(site, 'tower', dirname(name), part), data);
  }
  model.light = name;
} else await add(model.light);
delete model.download;

for (const photo of poses.photos) {
  const large = `photos-web/${photo.id}.webp`;
  if (await has(large)) photo.original = large;
  else delete photo.original;
  for (const name of new Set([photo.full, photo.thumb, photo.mid, photo.original])) if (name) await add(name);
}
await writeFile(join(site, 'tower/poses-odm.json'), JSON.stringify(poses));

// The page asks for these first, so the browser can fetch them while it still reads the app.
const page = await readFile(join(site, 'index.html'), 'utf8');
const early = ['poses-odm.json', `${model.pack}index.json`]
  .map((name) => `<link rel="preload" as="fetch" crossorigin href="/tower/${name}">`).join('');
await writeFile(join(site, 'index.html'), page.replace('</head>', `${early}</head>`));

// Files under assets and pack change their address when they change. noindex keeps the site out of search results.
await writeFile(join(site, '_headers'), `/*
  X-Robots-Tag: noindex
/assets/*
  Cache-Control: public, max-age=31536000, immutable
/tower/pack/*
  Cache-Control: public, max-age=31536000, immutable
`);

let [files, bytes] = [0, 0];
for (const entry of await readdir(site, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const { size } = await stat(join(entry.parentPath, entry.name));
  if (size > LARGEST) throw new Error(`${entry.name} is over 25 MB.`);
  files++;
  bytes += size;
}
const large = poses.photos.filter(({ original }) => original).length;
console.log(`${files} files, ${Math.round(bytes / 1e6)} MB in site/, with ${large} of ${poses.photos.length} photos at full size`);
