import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import './style.css';
import type { Vector3 } from 'three';
import { parsePoses, photoRoll, towerFileUrl, type Photo, type Tower } from './data/poses.ts';
import { measure, pickBest, type View } from './match/picker.ts';
import { Panel } from './panel.ts';
import { loadCloud } from './scene/cloud.ts';
import { buildTower, type TowerModel } from './scene/tower.ts';
import { Viewer } from './scene/viewer.ts';

/** Where poses.json and the images live. Set VITE_TOWER_URL to serve them from S3 or R2. */
const BASE = import.meta.env.VITE_TOWER_URL ?? '/tower';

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
  const standIn = new URLSearchParams(location.search).get('tower') === 'stand-in';
  const real = await readTower('poses-odm.json');
  const tower = real && !standIn ? real : await readTower('poses.json');
  if (!tower) {
    throw new Error(`There is no tower data at ${BASE}. Run "npm run placeholder" to make some.`);
  }
  if (real) offerSwitch(tower === real);
  const model = tower.model
    ? await loadCloud(tower.model.tower, tower.model.surroundings)
    : buildTower(tower.center, tower.height);
  start(tower, model);
}

function offerSwitch(real: boolean) {
  const towers = document.getElementById('towers')!;
  towers.hidden = false;
  towers.querySelector<HTMLInputElement>(`[value=${real ? 'real' : 'stand-in'}]`)!.checked = true;
  towers.addEventListener('change', (event) => {
    location.search = `?tower=${(event.target as HTMLInputElement).value}`;
  });
}

const panel = new Panel();

function start(tower: Tower, model: TowerModel) {
  let seen: { view: View; target: Vector3 | null } | null = null;
  let best: Photo | null = null;
  /** A photo opened from the capture layer. It stays until released or flown to. */
  let held: Photo | null = null;
  /** A photo to lay over the 3D view once the view has flown to it. */
  let laid: Photo | null = null;
  const overlay = document.getElementById('overlay') as HTMLImageElement;
  const strength = document.getElementById('strength')!;

  const refresh = () => {
    if (!seen) return;
    const { view, target } = seen;
    best = target && pickBest(tower.photos, view, target, best);
    const photo = held ?? best;
    viewer.markPhoto(photo);
    if (photo) {
      void panel.show(photo, target && measure(photo, view, target), held !== null);
    } else {
      panel.say(target
        ? 'No photo shows this from here. Move to another part of the tower, or turn on the capture layer to see where photos were taken.'
        : 'You are looking away from the tower.');
    }
  };

  const viewer = new Viewer(document.getElementById('view')!, tower, model, {
    onSettle(view, target) {
      seen = { view, target };
      refresh();
      strength.hidden = overlay.hidden = !laid;
    },
    onGrab() {
      laid = null;
      strength.hidden = overlay.hidden = true;
    },
    onOpen(photo) { held = photo; refresh(); },
    onHover(photo, x, y) {
      const hint = document.getElementById('hint')!;
      hint.hidden = !photo;
      if (!photo) return;
      hint.textContent = `${photo.id}, flight ${photo.flight}. Double-click to open.`;
      hint.style.translate = `${x}px ${y}px`;
    },
  });

  panel.setSource(tower.source === 'made-up'
    ? `Made-up tower with ${tower.photos.length} placeholder images.`
    : `${tower.photos.length} photos.`);
  document.getElementById('modes')!.addEventListener('change', (event) => {
    viewer.showCaptures((event.target as HTMLInputElement).value === 'captures');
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
  strength.addEventListener('input', (event) => {
    overlay.style.opacity = String(Number((event.target as HTMLInputElement).value) / 100);
  });
  panel.onRelease = () => { held = null; refresh(); };
}

load().catch((error: Error) => panel.say(error.message));
