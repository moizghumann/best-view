import '@fontsource-variable/inter';
import './style.css';
import type { Vector3 } from 'three';
import { parsePoses, photoRoll, towerFileUrl, type Photo, type Tower } from './data/poses.ts';
import { measure, otherAngles, pickBest, type View } from './match/picker.ts';
import { describe } from './match/words.ts';
import { Panel } from './panel.ts';
import { loadClouds, standInClouds, type Clouds } from './scene/cloud.ts';
import { Ruler } from './ruler.ts';
import { Viewer } from './scene/viewer.ts';
import { Timeline } from './timeline.ts';
import { Zoom } from './zoom.ts';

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
    if (photo.original) photo.original = towerFileUrl(BASE, photo.original);
  }
  if (tower.model) {
    tower.model.tower = towerFileUrl(BASE, tower.model.tower);
    tower.model.surroundings = towerFileUrl(BASE, tower.model.surroundings);
    if (tower.model.mesh) tower.model.mesh = towerFileUrl(BASE, tower.model.mesh);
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
  start(tower, tower.model ? await loadClouds(tower.model, (share) => {
    panel.say(`Loading the tower, ${Math.round(share * 100)}%`);
  }) : standInClouds(tower.center, tower.height));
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
    best = target && pickBest(tower.photos, view, target, best, viewer.hides);
    const photo = held ?? best;
    viewer.markPhoto(photo);
    if (photo) timeline.show(photo);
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
      const instead = target ? otherAngles(tower.photos, view, target, null, 4) : [];
      panel.say(!target ? 'You are looking away from the tower.' : instead.length
        ? 'The drone took no photo of this from your side.'
        : 'No photo shows this spot. Turn on Flights to see where the photos were taken.', instead);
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
      ruler.draw();
      seen = { view, target };
      if (!panel.photo) return;
      panel.point(target && measure(panel.photo, view, target).inPhoto);
      joinRings();
    },
    onSettle(view, target) {
      seen = { view, target };
      refresh();
      strength.hidden = overlay.hidden = !laid;
      viewer.setSharp(laid !== null);
    },
    onGrab() {
      laid = null;
      strength.hidden = overlay.hidden = true;
    },
    onOpen: open,
    onPoint(point) { ruler.add(point); },
    onHover(photo, x, y) {
      const hint = element<HTMLElement>('#hint');
      hint.hidden = !photo;
      if (!photo) return;
      hint.textContent = `${photo.id}, flight ${photo.flight}. Double-click to open.`;
      hint.style.translate = `${x}px ${y}px`;
    },
  });

  if (import.meta.env.DEV) Object.assign(window, { viewer });    // for trying things in the console

  const ruler = new Ruler(viewer.project);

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
  if (tower.model?.download) {
    const link = document.createElement('a');
    link.href = towerFileUrl(BASE, tower.model.download);
    link.download = '';
    link.textContent = 'Download OBJ';
    element('#facts').append(link);
  }

  const mesh = tower.model?.mesh;
  if (mesh) {
    const shapes = element<HTMLElement>('#shapes');
    shapes.hidden = false;
    shapes.addEventListener('change', (event) => {
      void viewer.showMesh((event.target as HTMLInputElement).value === 'mesh' ? mesh : null);
    });
  }

  const timeline = new Timeline(tower.photos, {
    onSeek(at, playing) {
      document.body.classList.toggle('playing', playing);
      viewer.rideTo(at);
      const photo = tower.photos[Math.round(at)]!;
      if (photo !== held) open(photo);
      for (const ahead of tower.photos.slice(Math.round(at) + 1, Math.round(at) + 6)) new Image().src = ahead.full;
    },
    onStop() {
      document.body.classList.remove('playing');
      viewer.endRide();
      refresh();
    },
  });

  element<HTMLInputElement>('#flights').addEventListener('change', (event) => {
    const { checked } = event.target as HTMLInputElement;
    viewer.showCaptures(checked);
    timeline.setVisible(checked);
    element<HTMLElement>('#facts').hidden = checked;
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
  const zoom = new Zoom();
  panel.onCloser = (photo, place) => zoom.open(photo, place);
  strength.addEventListener('input', (event) => {
    overlay.style.opacity = String(Number((event.target as HTMLInputElement).value) / 100);
  });
  const release = () => { held = null; refresh(); };
  panel.onRelease = release;

  /** Opens the photo taken before or after the one on screen. */
  const step = (by: number) => {
    const next = panel.photo && tower.photos[tower.photos.indexOf(panel.photo) + by];
    if (next) open(next);
  };
  const ruled = element<HTMLInputElement>('#measure');
  ruled.addEventListener('change', () => {
    viewer.measuring = ruled.checked;
    document.body.classList.toggle('measuring', ruled.checked);
    ruler.clear();
  });
  const flights = element<HTMLInputElement>('#flights');
  const lamp = element<HTMLInputElement>('#lamp');
  const keys: Record<string, () => void> = {
    ArrowLeft: () => step(-1),
    ArrowRight: () => step(1),
    Escape: release,
    f: () => { if (panel.photo) panel.onFly(panel.photo); },
    o: () => { if (panel.photo) panel.onLay(panel.photo); },
    l: () => lamp.click(),
    m: () => ruled.click(),
    ' ': () => { if (!flights.checked) flights.click(); timeline.toggle(); },
  };
  addEventListener('keydown', (event) => {
    const inControl = event.target instanceof HTMLInputElement
      || (event.target instanceof HTMLButtonElement && event.key === ' ');
    if (inControl || event.metaKey || event.ctrlKey || event.altKey || document.querySelector('dialog[open]')) return;
    const act = keys[event.key];
    if (!act) return;
    event.preventDefault();
    act();
  });
}

load().catch((error: Error) => panel.say(error.message));
