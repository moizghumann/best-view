import { MathUtils, Quaternion, Vector3 } from 'three';
import { FLOORS } from '../scene/look.ts';

/** `poses.json`, as the data scripts write it. World axes are x east, y up, z south, in metres. */
export interface PosesFile {
  version: 1;
  /** `made-up` marks the placeholder tower. The app treats every source the same way. */
  source: 'dji' | 'odm' | 'made-up';
  origin: { lat: number; lon: number; alt: number };
  tower: { center: [x: number, z: number]; height: number };
  /** The reconstructed tower. Without it the app draws the stand-in. */
  model?: {
    /** PLY point clouds in world axes: the tower itself, and everything around it. */
    tower: string;
    surroundings: string;
    /** The folder with the same points in small files to stream, made by scripts/pack.ts. */
    pack?: string;
    /** The textured 3D model as a GLB, in the same axes and with the same zero. */
    mesh?: string;
    /** The same model in far fewer bytes, also made by scripts/pack.ts. */
    light?: string;
    /** The same model as a zipped OBJ, to download. */
    download?: string;
    /** A second model, drawn from the photos: real bars, pipes and flat panels. */
    clean?: string;
    /** The clean model in fewer bytes, made by scripts/pack.ts. */
    cleanLight?: string;
    /** How far out the clean model stands at each metre of height, worked out by scripts/site.ts. */
    cleanReach?: number[];
    /** The drawn model as a zipped OBJ, to download. */
    cleanDownload?: string;
  };
  /** Every photo in one picture, row by row, made by scripts/pack.ts. */
  sheet?: Sheet;
  photos: {
    id: string;
    full: string;
    thumb: string;
    /** About 1,000 pixels across, for the photos beside the main one. */
    mid?: string;
    /** The photo at its full 20 megapixels, for zooming in. */
    original?: string;
    flight: number;
    position: [number, number, number];
    quaternion: [number, number, number, number];
    /** Degrees. */
    vfov: number;
    aspect: number;
  }[];
}

export interface Sheet { file: string; columns: number; rows: number }

export interface Photo {
  id: string;
  full: string;
  thumb: string;
  /** The full photo when there is no size between it and the thumbnail. */
  mid: string;
  original: string | null;
  flight: number;
  position: Vector3;
  quaternion: Quaternion;
  /** Radians. */
  vfov: number;
  aspect: number;
}

export interface Tower {
  source: PosesFile['source'];
  /** Where the tower's centre line meets height 0. */
  center: Vector3;
  height: number;
  model: PosesFile['model'] | null;
  sheet: Sheet | null;
  photos: Photo[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function numbers(value: unknown, count: number, what: string): number[] {
  if (!Array.isArray(value) || value.length !== count || !value.every(isNumber)) {
    throw new Error(`${what} must be ${count} numbers`);
  }
  return value;
}

function positive(value: unknown, what: string): number {
  if (!isNumber(value) || value <= 0) throw new Error(`${what} must be a number above 0`);
  return value;
}

function text(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value) throw new Error(`${what} must be text`);
  return value;
}

function parsePhoto(raw: unknown, index: number): Photo {
  if (!isObject(raw)) throw new Error(`photo ${index} must be an object`);
  const id = text(raw.id, `photo ${index}: id`);
  if (!isNumber(raw.flight)) throw new Error(`${id}: flight must be a number`);
  return {
    id,
    full: text(raw.full, `${id}: full`),
    thumb: text(raw.thumb, `${id}: thumb`),
    mid: text(raw.mid ?? raw.full, `${id}: mid`),
    original: raw.original === undefined ? null : text(raw.original, `${id}: original`),
    flight: raw.flight,
    position: new Vector3().fromArray(numbers(raw.position, 3, `${id}: position`)),
    quaternion: new Quaternion()
      .fromArray(numbers(raw.quaternion, 4, `${id}: quaternion`)).normalize(),
    vfov: MathUtils.degToRad(positive(raw.vfov, `${id}: vfov`)),
    aspect: positive(raw.aspect, `${id}: aspect`),
  };
}

function parseSheet(raw: unknown): Sheet {
  if (!isObject(raw)) throw new Error('sheet must be an object');
  return {
    file: text(raw.file, 'sheet file'),
    columns: positive(raw.columns, 'sheet columns'),
    rows: positive(raw.rows, 'sheet rows'),
  };
}

/** Checks a parsed `poses.json` and converts it to Three.js types. Throws on the first problem. */
export function parsePoses(raw: unknown): Tower {
  if (!isObject(raw)) throw new Error('poses.json must hold an object');
  if (raw.version !== 1) throw new Error(`this viewer reads version 1, not version ${raw.version}`);
  if (!isObject(raw.tower)) throw new Error('tower is missing');
  const [x, z] = numbers(raw.tower.center, 2, 'tower center') as [number, number];
  const height = positive(raw.tower.height, 'tower height');
  if (raw.model !== undefined && !isObject(raw.model)) throw new Error('model must be an object');
  if (!Array.isArray(raw.photos) || raw.photos.length === 0) throw new Error('there are no photos');
  return {
    source: raw.source as Tower['source'],
    center: new Vector3(x, 0, z),
    height,
    model: raw.model ? {
      tower: text(raw.model.tower, 'model tower'),
      surroundings: text(raw.model.surroundings, 'model surroundings'),
      ...(raw.model.pack !== undefined && { pack: text(raw.model.pack, 'model pack') }),
      ...(raw.model.mesh !== undefined && { mesh: text(raw.model.mesh, 'model mesh') }),
      ...(raw.model.light !== undefined && { light: text(raw.model.light, 'model light') }),
      ...(raw.model.download !== undefined && { download: text(raw.model.download, 'model download') }),
      ...(raw.model.clean !== undefined && { clean: text(raw.model.clean, 'clean model') }),
      ...(raw.model.cleanLight !== undefined && { cleanLight: text(raw.model.cleanLight, 'light clean model') }),
      ...(raw.model.cleanReach !== undefined && { cleanReach: numbers(raw.model.cleanReach, FLOORS, 'clean model reach') }),
      ...(raw.model.cleanDownload !== undefined && { cleanDownload: text(raw.model.cleanDownload, 'clean model download') }),
    } : null,
    sheet: raw.sheet === undefined ? null : parseSheet(raw.sheet),
    photos: raw.photos.map(parsePhoto),
  };
}

/** How far, in radians, a photo leans from level. Clockwise is positive. */
export function photoRoll({ quaternion }: Photo): number {
  const right = new Vector3(1, 0, 0).applyQuaternion(quaternion);
  const up = new Vector3(0, 1, 0).applyQuaternion(quaternion);
  return Math.atan2(-right.y, up.y);
}

export const towerFileUrl = (base: string, path: string): string =>
  `${base.replace(/\/+$/, '')}/${path}`;
