import '@fontsource-variable/inter';
import './style.css';
import type { Vector3 } from 'three';
import { parsePoses, photoRoll, towerFileUrl, type Photo, type Tower } from './data/poses.ts';
import { measure, otherAngles, pickBest, type View } from './match/picker.ts';
import { describe } from './match/words.ts';
import { Panel } from './panel.ts';
import { loadClouds, standInClouds, type Clouds } from './scene/cloud.ts';
import { Viewer } from './scene/viewer.ts';

const address = new URLSearchParams(location.search);
/**
 * Where poses.json and the images live. Set VITE_TOWER_URL to serve them from S3 or R2. While
 * developing, ?data=/another-folder in the address reads a different tower.
 */
const BASE = (import.meta.env.DEV && address.get('data')) || (import.meta.env.VITE_TOWER_URL ?? '/tower');
const element = <T extends Element>(selector: string) => document.querySelector(selector) as unknown as T;

/** Reads one of the files that describe the tower, or null when it is not there. */
async function readTower(name: string): Promise<Tower | null> {
  const response = await fetch(towerFileUrl(BASE, name));
  // The dev server answers a missing file with the page itself.
  if (!response.ok || !response.headers.get('content-type')?.includes('json')) return null;
  const tower = parsePoses(await response.json());
  for (const photo of tower.photos) {
    photo.full = towerFileUrl(BASE, photo.full);
    photo.thumb = towerFileUrl(BASE, photo.thumb);
  }
  if (tower.model) {
    tower.model.tower = towerFileUrl(BASE, tower.model.tower);
    tower.model.surroundings = towerFileUrl(BASE, tower.model.surroundings);
  }
  return tower;
}

/** The reconstructed tower when there is one, unless the address asks for the stand-in. */
async function load() {
  const standIn = address.get('tower') === 'stand-in';
  const tower = (standIn ? null : await readTower('poses-odm.json')) ?? await readTower('poses.json');
  if (!tower) {
    throw new Error(`There is no tower data at ${BASE}. Run "npm run placeholder" to make some.`);
  }
  start(tower, tower.model ? await loadClouds(tower.model) : standInClouds(tower.center, tower.height));
}

const panel = new Panel();

function start(tower: Tower, clouds: Clouds) {
  let seen: { view: View; target: Vector3 | null } | null = null;
  let best: Photo | null = null;
  /** A photo the person opened. It stays until released or flown to. */
  let held: Photo | null = null;
  /** A photo to lay over the 3D view once the view has flown to it. */
  let laid: Photo | null = null;
  const overlay = element<HTMLImageElement>('#overlay');
  const strength = element<HTMLElement>('#strength');

  const refresh = () => {
    if (!seen) return;
    const { view, target } = seen;
    best = target && pickBest(tower.photos, view, target, best);
    const photo = held ?? best;
    viewer.markPhoto(photo);
    if (photo) {
      void panel.show({
        photo,
        place: target ? describe(target, tower.center, photo.position) : photo.id,
        measure: target && measure(photo, view, target),
        away: target && photo.position.distanceTo(target),
        held: held !== null,
        others: target ? otherAngles(tower.photos, view, target, photo, 4) : [],
      });
    } else {
      panel.say(target
        ? 'No photo shows this from here. Move to another part of the tower, or turn on Flights to see where photos were taken.'
        : 'You are looking away from the tower.');
    }
    joinRings();
  };

  /** Draws the line from the middle of the 3D view to the same spot in the photo. */
  const joinRings = () => {
    const [aim, spot] = [element<HTMLElement>('#aim'), element<HTMLElement>('#spot')];
    aim.hidden = !panel.photo || laid !== null;
    const shown = !aim.hidden && !spot.hidden && innerWidth > 832;
    element('#link').classList.toggle('shown', shown);
    if (!shown) return;
    const [a, b] = [aim.getBoundingClientRect(), spot.getBoundingClientRect()];
    const [ax, ay, bx, by] = [a.x + a.width / 2, a.y + a.height / 2, b.x + b.width / 2, b.y + b.height / 2];
    const length = Math.hypot(bx - ax, by - ay);
    const [ux, uy] = [(bx - ax) / length * a.width / 2, (by - ay) / length * a.width / 2];
    const line = element('#link line');
    for (const [name, value] of Object.entries({ x1: ax + ux, y1: ay + uy, x2: bx - ux, y2: by - uy })) {
      line.setAttribute(name, String(value));
    }
  };
  panel.onDraw = joinRings;

  const viewer = new Viewer(element('#canvas'), element('#stage'), tower, clouds, {
    onMove(view, target) {
      if (!panel.photo) return;
      panel.point(target && measure(panel.photo, view, target).inPhoto);
      joinRings();
    },
    onSettle(view, target) {
      seen = { view, target };
      refresh();
      strength.hidden = overlay.hidden = !laid;
    },
    onGrab() {
      laid = null;
      strength.hidden = overlay.hidden = true;
    },
    onOpen: open,
    onHover(photo, x, y) {
      const hint = element<HTMLElement>('#hint');
      hint.hidden = !photo;
      if (!photo) return;
      hint.textContent = `${photo.id}, flight ${photo.flight}. Double-click to open.`;
      hint.style.translate = `${x}px ${y}px`;
    },
  });

  function open(photo: Photo) { held = photo; refresh(); }

  const facts: [string, string][] = [
    [(viewer.pointCount / 1e6).toFixed(1), 'million points'],
    [String(tower.photos.length), tower.source === 'made-up' ? 'placeholder photos' : 'photos'],
    [`${Math.round(tower.height)} m`, 'tall'],
  ];
  element('#facts').replaceChildren(...facts.map(([value, name]) => {
    const fact = document.createElement('span');
    const bold = document.createElement('b');
    bold.textContent = value;
    fact.append(bold, name);
    return fact;
  }));

  element<HTMLInputElement>('#flights').addEventListener('change', (event) => {
    viewer.showCaptures((event.target as HTMLInputElement).checked);
  });
  element<HTMLInputElement>('#lamp').addEventListener('change', (event) => {
    viewer.setLampStrength((event.target as HTMLInputElement).checked ? 1 : 0);
  });
  const fly = (photo: Photo) => {
    strength.hidden = overlay.hidden = true;
    held = null;
    best = photo;
    viewer.flyTo(photo);
  };
  panel.onFly = (photo) => { laid = null; fly(photo); };
  panel.onLay = (photo) => {
    laid = photo;
    overlay.src = photo.full;
    overlay.style.rotate = `${photoRoll(photo)}rad`;      // the 3D view is always level
    fly(photo);
  };
  panel.onOpen = open;
  strength.addEventListener('input', (event) => {
    overlay.style.opacity = String(Number((event.target as HTMLInputElement).value) / 100);
  });
  panel.onRelease = () => { held = null; refresh(); };
}

load().catch((error: Error) => panel.say(error.message));
