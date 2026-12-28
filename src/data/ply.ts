/** Coloured points: three numbers per point in each array. */
export interface Points { xyz: Float32Array; rgb: Uint8Array }

const SIZES: Record<string, number> = {
  char: 1, uchar: 1, int8: 1, uint8: 1, short: 2, ushort: 2, int16: 2, uint16: 2,
  int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8,
};

/** Reads the position and colour of every vertex in a binary little-endian PLY file. */
export function readPly(file: Uint8Array): Points {
  const text = new TextDecoder('latin1').decode(file.subarray(0, 4096));
  const end = text.indexOf('end_header\n');
  if (!text.startsWith('ply') || end < 0) throw new Error('this is not a PLY file');
  const header = text.slice(0, end);
  if (!header.includes('format binary_little_endian')) throw new Error('the PLY must be binary little-endian');
  const [, count, body] = /element vertex (\d+)\n((?:property .*\n)+)/.exec(header) ?? [];
  if (!count || !body) throw new Error('the PLY has no vertices');

  const at: Record<string, { offset: number; type: string }> = {};
  let stride = 0;
  for (const line of body.trim().split('\n')) {
    const [, type, name] = line.split(' ') as [string, string, string];
    if (!SIZES[type]) throw new Error(`the PLY has a property this reader does not know: ${line}`);
    at[name] = { offset: stride, type };
    stride += SIZES[type];
  }
  const coordinates = ['x', 'y', 'z'].map((name) => at[name]);
  const colors = ['red', 'green', 'blue'].map((name) => at[name] ?? at[`diffuse_${name}`]);

  const total = Number(count);
  const data = file.subarray(end + 'end_header\n'.length);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (view.byteLength < total * stride) throw new Error('the PLY file is cut short');
  const points: Points = { xyz: new Float32Array(total * 3), rgb: new Uint8Array(total * 3) };
  for (let i = 0; i < total; i++) {
    for (let axis = 0; axis < 3; axis++) {
      const c = coordinates[axis]!;
      const from = i * stride + c.offset;
      points.xyz[i * 3 + axis] = SIZES[c.type] === 8 ? view.getFloat64(from, true) : view.getFloat32(from, true);
      const color = colors[axis];
      points.rgb[i * 3 + axis] = color ? view.getUint8(i * stride + color.offset) : 200;
    }
  }
  return points;
}

export function writePly({ xyz, rgb }: Points): Uint8Array {
  const count = xyz.length / 3;
  const header = new TextEncoder().encode([
    'ply', 'format binary_little_endian 1.0', `element vertex ${count}`,
    'property float x', 'property float y', 'property float z',
    'property uchar red', 'property uchar green', 'property uchar blue', 'end_header', '',
  ].join('\n'));
  const out = new Uint8Array(header.length + count * 15);
  out.set(header);
  const view = new DataView(out.buffer, header.length);
  for (let i = 0; i < count; i++) {
    for (let axis = 0; axis < 3; axis++) {
      view.setFloat32(i * 15 + axis * 4, xyz[i * 3 + axis]!, true);
      view.setUint8(i * 15 + 12 + axis, rgb[i * 3 + axis]!);
    }
  }
  return out;
}
