import { Vector3 } from 'three';
import { blockStart, decodeBlocks, LEVELS, STRIDE } from '../data/pack.ts';
import { readPly } from '../data/ply.ts';
import { firstCount, packScan, PARTS, type Part, type ScanFile } from '../data/scan.ts';

/** What the page asks for. Fetching and unpacking happen here, so that the page never waits. */
export type Job =
  | { kind: 'first'; url: string; index: ScanFile; bytes?: number }
  | { kind: 'level'; url: string; count: number; level: number }
  | { kind: 'ply'; tower: string; surroundings: string; center: [number, number, number] };

export interface FirstAnswer { first: Record<Part, Uint16Array>; bits: Uint8Array }
export interface PlyAnswer {
  index: Omit<ScanFile, 'version'>; data: Record<Part, Uint16Array>; bits: Uint8Array;
}

async function get(url: string, inflate: boolean, onBytes?: (got: number, of: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url);
  // The dev server answers a missing file with the page itself.
  if (!response.ok || !response.body || response.headers.get('content-type')?.includes('html')) {
    throw new Error(`The reconstruction could not be loaded from ${url}.`);
  }
  let { body } = response;
  if (onBytes) {
    const size = Number(response.headers.get('content-length'));
    onBytes(0, size);
    body = body.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(part, out) { onBytes(part.length, 0); out.enqueue(part); },
    }));
  }
  if (inflate) body = body.pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(body).arrayBuffer());
}

/** Reports how far a download is, as a share of everything asked for. */
function meter(id: number) {
  let [got, of] = [0, 0];
  return (more: number, size: number) => {
    got += more;
    of += size;
    if (of) postMessage({ id, share: Math.min(got / of, 1) });
  };
}

async function run(id: number, job: Job): Promise<[unknown, Transferable[]]> {
  if (job.kind === 'level') {
    const [from, to] = LEVELS[job.level]!;
    const file = await get(job.url, true);
    const out = new Uint16Array((blockStart(job.count, to) - blockStart(job.count, from)) * STRIDE);
    decodeBlocks(file, job.count, [from, to], out);
    return [out, [out.buffer]];
  }
  if (job.kind === 'first') {
    const { clouds } = job.index;
    const file = await get(job.url, true, meter(id));
    let at = 0;
    const first = Object.fromEntries(PARTS.map((part) => {
      const out = new Uint16Array(firstCount(clouds[part]) * STRIDE);
      let to = 0;
      for (const { count } of clouds[part].tiles) {
        const size = blockStart(count, LEVELS[0][1]);
        decodeBlocks(file.subarray(at), count, LEVELS[0], out, to);
        at += size * 8;
        to += size;
      }
      return [part, out];
    })) as Record<Part, Uint16Array<ArrayBuffer>>;
    const bits = file.slice(at);
    return [{ first, bits } satisfies FirstAnswer, [first.tower.buffer, first.surroundings.buffer, bits.buffer]];
  }
  const count = meter(id);
  const [tower, surroundings] = await Promise.all([get(job.tower, false, count), get(job.surroundings, false, count)]);
  const { clouds, data, fade, solid } = packScan(
    { tower: readPly(tower), surroundings: readPly(surroundings) }, new Vector3(...job.center));
  const { file, bits } = solid.pack();
  return [{ index: { clouds, fade, solid: file }, data, bits } satisfies PlyAnswer,
    [data.tower.buffer, data.surroundings.buffer, bits.buffer]];
}

addEventListener('message', async ({ data: { id, job } }: MessageEvent<{ id: number; job: Job }>) => {
  try {
    const [answer, moved] = await run(id, job);
    postMessage({ id, answer }, { transfer: moved });
  } catch (error) {
    postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
});
