import { MathUtils, Quaternion, Vector3 } from 'three';

/** `poses.json`, as the data scripts write it. World axes are x east, y up, z south, in metres. */
export interface PosesFile {
  version: 1;
  /** `made-up` marks the placeholder tower. The app treats every source the same way. */
  source: 'dji' | 'odm' | 'made-up';
  origin: { lat: number; lon: number; alt: number };
  tower: { center: [x: number, z: number]; height: number };
  photos: {
    id: string;
    full: string;
    thumb: string;
    flight: number;
    position: [number, number, number];
    quaternion: [number, number, number, number];
    /** Degrees. */
    vfov: number;
    aspect: number;
  }[];
}

export interface Photo {
  id: string;
  full: string;
  thumb: string;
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
    flight: raw.flight,
    position: new Vector3().fromArray(numbers(raw.position, 3, `${id}: position`)),
    quaternion: new Quaternion()
      .fromArray(numbers(raw.quaternion, 4, `${id}: quaternion`)).normalize(),
    vfov: MathUtils.degToRad(positive(raw.vfov, `${id}: vfov`)),
    aspect: positive(raw.aspect, `${id}: aspect`),
  };
}

/** Checks a parsed `poses.json` and converts it to Three.js types. Throws on the first problem. */
export function parsePoses(raw: unknown): Tower {
  if (!isObject(raw)) throw new Error('poses.json must hold an object');
  if (raw.version !== 1) throw new Error(`this viewer reads version 1, not version ${raw.version}`);
  if (!isObject(raw.tower)) throw new Error('tower is missing');
  const [x, z] = numbers(raw.tower.center, 2, 'tower center') as [number, number];
  const height = positive(raw.tower.height, 'tower height');
  if (!Array.isArray(raw.photos) || raw.photos.length === 0) throw new Error('there are no photos');
  return {
    source: raw.source as Tower['source'],
    center: new Vector3(x, 0, z),
    height,
    photos: raw.photos.map(parsePhoto),
  };
}

export const towerFileUrl = (base: string, path: string): string =>
  `${base.replace(/\/+$/, '')}/${path}`;
