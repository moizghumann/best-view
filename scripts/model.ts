import { execFile } from 'node:child_process';
import { readdir, rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { clearNodeTransform, prune } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';

/** All the textures together may take as much as one square of this many pixels a side. */
const TEXTURE_SIDE = 8192;

/**
 * Turns the GLB that OpenDroneMap makes into one in world axes, with the ground at 0 and no
 * compression that needs a decoder.
 */
export async function convertModel(from: string, to: string, ground: number): Promise<void> {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() });
  const model = await io.read(from);
  model.createExtension(KHRDracoMeshCompression).dispose();

  // It has z up and heights above sea level.
  const turned = model.createNode()
    .setRotation([-Math.SQRT1_2, 0, 0, Math.SQRT1_2]).setTranslation([0, -ground, 0]);
  const scene = model.getRoot().getDefaultScene() ?? model.getRoot().listScenes()[0]!;
  for (const node of scene.listChildren()) turned.addChild(node);
  scene.addChild(turned);
  clearNodeTransform(turned);
  for (const node of turned.listChildren()) clearNodeTransform(node);

  const textures = await Promise.all(model.getRoot().listTextures().map(async (texture) => {
    const { width, height } = await sharp(texture.getImage()!).metadata();
    return { texture, width, height };
  }));
  const total = textures.reduce((sum, { width, height }) => sum + width * height, 0);
  const shrink = Math.min(1, TEXTURE_SIDE / Math.sqrt(total));
  for (const { texture, width } of textures) {
    texture.setImage(await sharp(texture.getImage()!)
      .resize(Math.round(width * shrink)).jpeg({ quality: 88 }).toBuffer()).setMimeType('image/jpeg');
  }
  await model.transform(prune());
  await io.write(to, model);
}

/** Zips the OBJ, its materials and its textures. */
export async function zipObj(folder: string, to: string): Promise<void> {
  const files = (await readdir(folder)).filter((name) =>
    /^odm_textured_model_geo.*\.(obj|mtl|png|jpe?g)$/.test(name));
  await rm(to, { force: true });
  await promisify(execFile)('zip', ['-q', '-j', to, ...files.map((name) => folder + name)]);
}
