/** Prints a circle around the tower as GeoJSON, for OpenDroneMap. Usage: tower-boundary.ts <metres> */
import { readFileSync } from 'node:fs';
import { MathUtils } from 'three';
import type { PosesFile } from '../src/data/poses.ts';

const CORNERS = 32;
const radius = Number(process.argv[2]);
if (!(radius > 0)) throw new Error('give the radius in metres');
const { origin, tower, source } = JSON.parse(
  readFileSync(new URL('../public/tower/poses.json', import.meta.url), 'utf8')) as PosesFile;
if (source !== 'dji') throw new Error('public/tower does not hold the drone photos; run "npm run poses"');

const { degToRad, radToDeg } = MathUtils;
const ring = Array.from({ length: CORNERS + 1 }, (_, i) => {
  const angle = ((i % CORNERS) / CORNERS) * 2 * Math.PI;
  const east = tower.center[0] + radius * Math.cos(angle);
  const north = -tower.center[1] + radius * Math.sin(angle);
  return [
    origin.lon + radToDeg(east / (6378137 * Math.cos(degToRad(origin.lat)))),
    origin.lat + radToDeg(north / 6371000),
  ];
});
console.log(JSON.stringify({
  type: 'FeatureCollection',
  features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }],
}));
