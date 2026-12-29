/**
 * Reads the drone photos in data/tower/images and writes public/tower: poses.json,
 * 2000 px photos/ and 400 px thumbs/. Needs exiftool. The originals are only read.
 */
import { execFile } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { posesFromDji, type DjiShot } from '../src/data/djiPoses.ts';

const images = fileURLToPath(new URL('../data/tower/images/', import.meta.url));
const out = fileURLToPath(new URL('../public/tower/', import.meta.url));

/** The flights worth using, in the order flown, by the number in the file name. */
const FLIGHTS = [
  { flight: 2, first: 850, last: 929 },
  { flight: 5, first: 27, last: 106 },
  { flight: 7, first: 187, last: 266 },
  { flight: 9, first: 347, last: 406 },
  { flight: 10, first: 407, last: 502 },
];
const ORBITS = [2, 5, 7];
/** Metres above take-off, measured by eye from the top antennas in DJI_0858. */
const TOWER_HEIGHT = 62;

const TAGS = [
  'GPSLatitude', 'GPSLongitude', 'AbsoluteAltitude', 'RelativeAltitude', 'FlightYawDegree',
  'GimbalPitchDegree', 'GimbalRollDegree', 'FocalLengthIn35mmFormat', 'ImageWidth', 'ImageHeight',
] as const;

const { stdout } = await promisify(execFile)(
  'exiftool', ['-n', '-json', ...TAGS.map((tag) => `-${tag}`), '-ext', 'jpg', images],
  { maxBuffer: 64 * 1024 * 1024 });

const shots: DjiShot[] = [];
for (const tags of JSON.parse(stdout) as Record<string, unknown>[]) {
  const id = String(tags.SourceFile).replace(/^.*\//, '').replace(/\.jpg$/i, '');
  const number = Number(/^DJI_(\d+)$/.exec(id)?.[1]);
  const flight = FLIGHTS.find(({ first, last }) => number >= first && number <= last)?.flight;
  if (flight === undefined) continue;
  const read = (tag: (typeof TAGS)[number]): number => {
    const value = Number(tags[tag] ?? NaN);
    if (!Number.isFinite(value)) throw new Error(`${id} has no ${tag}`);
    return value;
  };
  shots.push({
    id,
    flight,
    lat: read('GPSLatitude'),
    lon: read('GPSLongitude'),
    absoluteAltitude: read('AbsoluteAltitude'),
    relativeAltitude: read('RelativeAltitude'),
    yaw: read('FlightYawDegree'),
    pitch: read('GimbalPitchDegree'),
    roll: read('GimbalRollDegree'),
    focal35: read('FocalLengthIn35mmFormat'),
    width: read('ImageWidth'),
    height: read('ImageHeight'),
  });
}
shots.sort((a, b) => a.flight - b.flight || a.id.localeCompare(b.id));
const poses = posesFromDji(shots, ORBITS, TOWER_HEIGHT);

await rm(`${out}photos`, { recursive: true, force: true });
await rm(`${out}thumbs`, { recursive: true, force: true });
await mkdir(`${out}photos`, { recursive: true });
await mkdir(`${out}thumbs`, { recursive: true });
for (const photo of poses.photos) {
  const web = await sharp(`${images}${photo.id}.JPG`)
    .resize(2000).jpeg({ quality: 82 }).toBuffer();
  await writeFile(out + photo.full, web);
  await sharp(web).resize(400).jpeg({ quality: 80 }).toFile(out + photo.thumb);
}
await writeFile(`${out}poses.json`, `${JSON.stringify(poses, null, 2)}\n`);

for (const { flight } of FLIGHTS) {
  console.log(`Flight ${flight}: ${shots.filter((s) => s.flight === flight).length} photos`);
}
console.log(`Tower centre: ${poses.tower.center.map((v) => v.toFixed(2)).join(', ')}`);
