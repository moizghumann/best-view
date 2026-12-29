interface Slice { buffer: number; byteOffset?: number; byteLength: number }
interface Gltf {
  buffers: { byteLength: number; uri?: string; extensions?: object }[];
  bufferViews: (Slice & { extensions?: { EXT_meshopt_compression?: Slice } })[];
}

/** Turns a GLB into a .gltf file and .bin files of at most `most` bytes where its parts allow. Nothing in it is changed. */
export function splitModel(glb: Uint8Array, name: string, most = 20e6): Map<string, Uint8Array> {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB file');
  const length = view.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + length))) as Gltf;
  const data = glb.subarray(28 + length);

  /** Everything that points into the data of the file, in the order it lies there. */
  const slices = gltf.bufferViews
    .map((own) => own.extensions?.EXT_meshopt_compression ?? own)
    .filter(({ buffer }) => buffer === 0)
    .sort((a, b) => (a.byteOffset ?? 0) - (b.byteOffset ?? 0));
  const files = new Map<string, Uint8Array>();
  let [start, end, buffer] = [0, 0, 0];
  const close = () => {
    const uri = name.replace(/\.gltf$/, `-${files.size}.bin`);
    files.set(uri, data.slice(start, end));
    gltf.buffers[buffer] = { byteLength: end - start, uri };
  };
  for (const slice of slices) {
    const at = slice.byteOffset ?? 0;
    if (at + slice.byteLength - start > most && at > start) {
      close();
      start = at;
      buffer = gltf.buffers.length;
    }
    end = Math.max(end, at + slice.byteLength);
    slice.buffer = buffer;
    slice.byteOffset = at - start;
  }
  close();
  files.set(name, new TextEncoder().encode(JSON.stringify(gltf)));
  return files;
}
