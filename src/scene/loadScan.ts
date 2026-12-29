import type { Vector3 } from 'three';
import type { Tower } from '../data/poses.ts';
import { levelFile, packScan, scanInMemory, type Scan, type ScanFile } from '../data/scan.ts';
import { Solid } from '../match/solid.ts';
import { sketchTower } from './sketch.ts';
import type { FirstAnswer, Job, PlyAnswer } from './unpack.worker.ts';

type Progress = (share: number) => void;
interface Waiting { done(answer: never): void; failed(error: Error): void; onProgress?: Progress | undefined }

/** Hands jobs to a few workers in turn. */
class Workers {
  private readonly all: Worker[];
  private readonly waiting = new Map<number, Waiting>();
  private jobs = 0;

  constructor(count: number) {
    this.all = Array.from({ length: count }, () => {
      const worker = new Worker(new URL('./unpack.worker.ts', import.meta.url), { type: 'module' });
      worker.addEventListener('message', ({ data: { id, answer, error, share } }) => {
        const job = this.waiting.get(id);
        if (!job) return;
        if (share !== undefined) { job.onProgress?.(share); return; }
        this.waiting.delete(id);
        if (error) job.failed(new Error(error)); else job.done(answer as never);
      });
      return worker;
    });
  }

  run<T>(job: Job, onProgress?: Progress): Promise<T> {
    const id = this.jobs++;
    return new Promise<T>((done, failed) => {
      this.waiting.set(id, { done, failed, onProgress });
      this.all[id % this.all.length]!.postMessage({ id, job });
    });
  }
}

/** Starts with a coarse picture of everything. The rest follows when the viewer asks for it. */
async function loadPacked(folder: string, onProgress: Progress): Promise<Scan> {
  const workers = new Workers(Math.min(Math.max((navigator.hardwareConcurrency || 4) - 2, 2), 4));
  const response = await fetch(`${folder}index.json`);
  if (!response.ok) throw new Error(`The reconstruction could not be loaded from ${folder}.`);
  const index = await response.json() as ScanFile;
  const { first, bits } = await workers.run<FirstAnswer>(
    { kind: 'first', url: new URL(`${folder}base.bin`, location.href).href, index }, onProgress);
  return {
    clouds: index.clouds,
    fade: index.fade,
    solid: Solid.unpack(index.solid, bits),
    first,
    load: (part, tile, level) => workers.run({
      kind: 'level', level, count: index.clouds[part].tiles[tile]!.count,
      url: new URL(folder + levelFile(part, tile, level), location.href).href,
    }),
  };
}

/** Reads the PLY files that a reconstruction leaves, before scripts/pack.ts has made them small. */
async function loadPly(model: NonNullable<Tower['model']>, center: Vector3, onProgress: Progress): Promise<Scan> {
  const at = (url: string) => new URL(url, location.href).href;
  const { index, data, bits } = await new Workers(1).run<PlyAnswer>({
    kind: 'ply', tower: at(model.tower), surroundings: at(model.surroundings), center: center.toArray(),
  }, onProgress);
  return scanInMemory({ ...index, data, solid: Solid.unpack(index.solid, bits) });
}

/** The reconstructed tower and what stands around it, or a stand-in when there is none yet. */
export function loadScan({ model, center, height }: Tower, onProgress: Progress): Promise<Scan> {
  if (model?.pack) return loadPacked(model.pack, onProgress);
  if (model) return loadPly(model, center, onProgress);
  return Promise.resolve(scanInMemory(packScan(sketchTower(center, height), center)));
}
