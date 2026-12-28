import { execFile } from 'node:child_process';
import { readdir, rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { clearNodeTransform, prune, textureCompress } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';

/** The longest side, in pixels, that all the textures laid side by side may add up to. */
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

  const count = Math.max(model.getRoot().listTextures().length, 1);
  const side = TEXTURE_SIDE / 2 ** Math.ceil(Math.log2(Math.sqrt(count)));
  await model.transform(
    textureCompress({ encoder: sharp, targetFormat: 'jpeg', quality: 88, resize: [side, side] }),
    prune());
  await io.write(to, model);
}

/** Zips the OBJ, its materials and its textures. */
export async function zipObj(folder: string, to: string): Promise<void> {
  const files = (await readdir(folder)).filter((name) =>
    /^odm_textured_model_geo.*\.(obj|mtl|png|jpe?g)$/.test(name));
  await rm(to, { force: true });
  await promisify(execFile)('zip', ['-q', '-j', to, ...files.map((name) => folder + name)]);
}
