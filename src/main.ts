import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import './style.css';
import type { Vector3 } from 'three';
import { parsePoses, towerFileUrl, type Photo, type Tower } from './data/poses.ts';
import { measure, pickBest, type View } from './match/picker.ts';
import { Panel } from './panel.ts';
import { Viewer } from './scene/viewer.ts';

/** Where poses.json and the images live. Set VITE_TOWER_URL to serve them from S3 or R2. */
const BASE = import.meta.env.VITE_TOWER_URL ?? '/tower';

async function loadTower(): Promise<Tower> {
  const url = towerFileUrl(BASE, 'poses.json');
  const response = await fetch(url);
  const isJson = response.headers.get('content-type')?.includes('json');
  if (!response.ok || !isJson) {
    throw new Error(`There is no tower data at ${url}. Run "npm run placeholder" to make some.`);
  }
  const tower = parsePoses(await response.json());
  for (const photo of tower.photos) {
    photo.full = towerFileUrl(BASE, photo.full);
    photo.thumb = towerFileUrl(BASE, photo.thumb);
  }
  return tower;
}

const panel = new Panel();

function start(tower: Tower) {
  let seen: { view: View; target: Vector3 | null } | null = null;
  let best: Photo | null = null;
  /** A photo opened from the capture layer. It stays until released or flown to. */
  let held: Photo | null = null;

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

  const viewer = new Viewer(document.getElementById('view')!, tower, {
    onSettle(view, target) { seen = { view, target }; refresh(); },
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
  panel.onFly = (photo) => { held = null; best = photo; viewer.flyTo(photo); };
  panel.onRelease = () => { held = null; refresh(); };
}

loadTower().then(start).catch((error: Error) => panel.say(error.message));
