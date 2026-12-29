import { expect, test } from 'vitest';
import { splitModel } from '../scripts/split-model.ts';

function glb(json: object, data: Uint8Array) {
  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const out = new Uint8Array(28 + text.length + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(12, text.length, true);
  out.set(new TextEncoder().encode(text), 20);
  view.setUint32(20 + text.length, data.length, true);
  out.set(data, 28 + text.length);
  return out;
}

test('every part of a split model still points at its own bytes', () => {
  const data = Uint8Array.from({ length: 40 }, (_, i) => i);
  const packed = { buffer: 0, byteOffset: 16, byteLength: 10 };
  const files = splitModel(glb({
    buffers: [{ byteLength: 40 }, { byteLength: 99, extensions: { EXT_meshopt_compression: { fallback: true } } }],
    bufferViews: [
      { buffer: 0, byteLength: 13 },
      { buffer: 1, byteOffset: 0, byteLength: 99, extensions: { EXT_meshopt_compression: packed } },
      { buffer: 0, byteOffset: 28, byteLength: 12 },
    ],
  }, data), 'model.gltf', 26);

  expect([...files.keys()]).toEqual(['model-0.bin', 'model-1.bin', 'model.gltf']);
  const { buffers, bufferViews } = JSON.parse(new TextDecoder().decode(files.get('model.gltf')));
  const read = ({ buffer, byteOffset, byteLength }: typeof packed) =>
    [...files.get(buffers[buffer].uri)!.subarray(byteOffset, byteOffset + byteLength)];
  expect(read(bufferViews[0])).toEqual([...data.subarray(0, 13)]);
  expect(read(bufferViews[1].extensions.EXT_meshopt_compression)).toEqual([...data.subarray(16, 26)]);
  expect(read(bufferViews[2])).toEqual([...data.subarray(28, 40)]);
  expect(bufferViews[1].buffer).toBe(1);
  expect(buffers[1].uri).toBeUndefined();
});
