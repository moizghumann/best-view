import '@fontsource-variable/geist-mono';
import '@fontsource-variable/inter';
import './style.css';
import type { Vector3 } from 'three';
import { parsePoses, photoRoll, towerFileUrl, type Photo, type Tower } from './data/poses.ts';
import { judge, measure, otherAngles, pickBest, rate, type Judged, type View } from './match/picker.ts';
import { describe, side } from './match/words.ts';
import { Material } from './material.ts';
import { Panel, type Other } from './panel.ts';
import type { Scan } from './data/scan.ts';
import { loadScan } from './scene/loadScan.ts';
import { Ruler } from './ruler.ts';
import { Viewer } from './scene/viewer.ts';
import { scramble } from './scramble.ts';
import { Strip } from './strip.ts';
import { Zoom } from './zoom.ts';

const address = new URLSearchParams(location.search);
/**
 * Where poses.json and the images live. Set VITE_TOWER_URL to serve them from S3 or R2. While
 * developing, ?data=/another-folder in the address reads a different tower.
 */
const BASE = (import.meta.env.DEV && address.get('data')) || (import.meta.env.VITE_TOWER_URL ?? '/tower');
const element = <T extends Element>(selector: string) => document.querySelector(selector) as unknown as T;

/** How many other photos to offer beside the one that matches. */
const OTHERS = 4;

/** Reads one of the files that describe the tower, or null when it is not there. */
async function readTower(name: string): Promise<Tower | null> {
  const response = await fetch(towerFileUrl(BASE, name));
  // The dev server answers a missing file with the page itself.
  if (!response.ok || !response.headers.get('content-type')?.includes('json')) return null;
  const tower = parsePoses(await response.json());
  for (const photo of tower.photos) {
    photo.full = towerFileUrl(BASE, photo.full);
    photo.mid = towerFileUrl(BASE, photo.mid);
    photo.thumb = towerFileUrl(BASE, photo.thumb);
    if (photo.original) photo.original = towerFileUrl(BASE, photo.original);
  }
  if (tower.model) {
    tower.model.tower = towerFileUrl(BASE, tower.model.tower);
    tower.model.surroundings = towerFileUrl(BASE, tower.model.surroundings);
    if (tower.model.pack) tower.model.pack = towerFileUrl(BASE, tower.model.pack);
    if (tower.model.mesh) tower.model.mesh = towerFileUrl(BASE, tower.model.light ?? tower.model.mesh);
    if (tower.model.clean) tower.model.clean = towerFileUrl(BASE, tower.model.cleanLight ?? tower.model.clean);
  }
  if (tower.sheet) tower.sheet.file = towerFileUrl(BASE, tower.sheet.file);
  return tower;
}

/** The reconstructed tower when there is one, unless the address asks for the stand-in. */
async function load() {
  const standIn = address.get('tower') === 'stand-in';
  const tower = (standIn ? null : await readTower('poses-odm.json')) ?? await readTower('poses.json');
  if (!tower) {
    throw new Error(`There is no tower data at ${BASE}. Run "npm run placeholder" to make some.`);
  }
  const { onLoad, enter, stop } = start(tower);
  const scan = await loadScan(tower, onLoad).catch((error: Error) => {
    stop();
    throw error;
  });
  enter(scan);
}

const panel = new Panel();
/** The photo comes in with the page, or as soon after it as it has loaded. Its box is never empty. */
panel.onFirst = () => document.body.classList.add('matched');

/** Sets everything up. The scene starts to appear at once, and the page follows once the tower stands. */
function start(tower: Tower) {
  const { photos, center } = tower;
  const { mesh, clean, download, cleanDownload } = tower.model ?? {};
  let seen: { view: View; target: Vector3 | null } | null = null;
  let best: Photo | null = null;
  /** A photo the person opened. It stays until released or flown to. */
  let held: Photo | null = null;
  /** The photo laid over the 3D view, and whether the view has reached it. */
  let laid: Photo | null = null;
  let landed = false;
  let peeking = false;
  let playing = false;
  const overlay = element<HTMLImageElement>('#overlay');
  const lamp = element<HTMLInputElement>('#lamp');
  const flights = element<HTMLInputElement>('#flights');
  const ruled = element<HTMLInputElement>('#measure');
  const peek = element<HTMLElement>('#peek');

  /** Another photo, with the side it was taken from and how far round from the view that is. */
  const other = (photo: Photo, view: View, target: Vector3): Other => {
    const from = side(center, photo.position);
    return {
      photo,
      side: from[0]!.toUpperCase() + from.slice(1),
      turn: `${Math.round(measure(photo, view, target).angle)}°`,
    };
  };

  /** Raises each bar of the strip by how well its photo matches the view. */
  const raise = (judged: Judged[]) => strip.rate(judged.length ? rate(judged) : photos.map(() => 0));

  /** Every photo held against the view. None when it faces away from the tower. */
  const judgeAll = (view: View, target: Vector3 | null) =>
    (target ? judge(photos, view, target, viewer.spots(view)) : []);

  /** The photos the drone took next. */
  const following = (photo: Photo) => {
    const at = photos.indexOf(photo) + 1;
    return photos.slice(at, at + OTHERS);
  };

  const refresh = () => {
    if (!seen) return;
    const { view, target } = seen;
    const judged = judgeAll(view, target);
    raise(judged);
    best = pickBest(judged, best);
    const photo = held ?? best;
    viewer.markPhoto(photo);
    if (photo) {
      strip.show(photo);
      void panel.show({
        photo,
        place: target ? describe(target, center, photo.position) : photo.id,
        measure: target && measure(photo, view, target),
        away: target && photo.position.distanceTo(target),
        held: held !== null,
        others: !target ? [] : (playing ? following(photo) : otherAngles(judged, target, photo, OTHERS))
          .map((each) => other(each, view, target)),
        title: playing ? 'Next' : 'Other angles',
      });
    } else {
      const instead = target
        ? otherAngles(judged, target, null, OTHERS).map((each) => other(each, view, target)) : [];
      panel.say(!target ? 'You are looking away from the tower.' : instead.length
        ? 'The drone took no photo of this from your side.' : 'No photo shows this spot.', instead);
    }
    joinRings();
  };

  /** Draws the line from the middle of the 3D view to the same spot in the photo. */
  const joinRings = () => {
    const [aim, spot] = [element<HTMLElement>('#aim'), element<HTMLElement>('#spot')];
    aim.hidden = !panel.photo || laid !== null || ruled.checked;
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

  const viewer = new Viewer(element('#canvas'), element('#stage'), tower, {
    onMove(view, target) {
      ruler.draw();
      seen = { view, target };
      raise(judgeAll(view, target));
      if (!panel.photo) return;
      panel.compare(target && measure(panel.photo, view, target), target && panel.photo.position.distanceTo(target));
      joinRings();
    },
    onSettle(view, target) {
      seen = { view, target };
      landed = laid !== null;
      viewer.setSharp(landed);
      refresh();
      if (!landed) return;
      overlay.classList.add('landing');
      setTimeout(() => overlay.classList.remove('landing'), 400);
      drawOverlay();
    },
    onGrab: () => lift(),
    onOpen: open,
    onPoint(point) {
      ruler.add(point);
      document.body.classList.add('measured');
    },
    onAppear(flown, points, height) {
      const values = [
        String(Math.round(flown * photos.length)),
        `${(points * viewer.pointCount / 1e6).toFixed(1)}M`,
        `${Math.round(height * tower.height)} m`,
      ];
      facts.forEach(({ fact, value }, i) => {
        if (value.textContent !== values[i]) value.textContent = values[i]!;
        fact.classList.toggle('shown', parseFloat(values[i]!) > 0);
      });
    },
    onArrive() {
      document.body.classList.remove('loading');
      strip.enter();
      refresh();
    },
    onWait: (waiting) => document.body.classList.toggle('waiting', waiting),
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

  const drawOverlay = () => {
    overlay.style.opacity = String(landed ? (material.value - material.last) / (1 - material.last) : 0);
  };

  /** Flies to where a photo was taken and lays it over the 3D view. */
  const lay = (photo: Photo) => {
    laid = photo;
    landed = false;
    document.body.classList.add('laid');
    drawOverlay();
    overlay.src = photo.full;
    overlay.style.setProperty('--aspect', String(photo.aspect));
    overlay.style.rotate = `${photoRoll(photo)}rad`;       // the 3D view is always level
    held = null;
    best = photo;
    viewer.flyTo(photo);
  };

  /** Takes the photo off at once, because the view is about to move away from it. */
  const lift = () => {
    if (!laid) return;
    overlay.classList.add('landing');
    setTimeout(() => overlay.classList.remove('landing'), 400);
    clear();
    material.leave();
  };

  const clear = () => {
    laid = null;
    landed = false;
    document.body.classList.remove('laid');
    viewer.setSharp(false);
    joinRings();
    drawOverlay();
  };

  /** The photo on screen. Where none matches the view, the one taken closest to it. */
  const nearest = () => {
    if (panel.photo || !seen) return panel.photo;
    const { view, target } = seen;
    const far = (photo: Photo) => photo.position.distanceTo(view.position);
    return (target && otherAngles(judgeAll(view, target), target, null, 1)[0])
      ?? photos.reduce((a, b) => (far(b) < far(a) ? b : a));
  };

  const hasModel = mesh !== undefined || clean !== undefined;
  const solid: [string, string][] = hasModel ? [['3D model', 'model']] : [];
  const showModel = (value: number) => {
    if (hasModel) viewer.setModel(Math.min(value / 0.5, 1));
  };
  const material = new Material([['Points', 'points'], ...solid, ['Photo', 'photo']], hasModel ? 1 : 0, (value) => {
    showModel(value);
    if (value > material.last) {
      if (!laid && !material.leaving) {
        if (playing) strip.stop();
        const photo = nearest();
        if (photo) lay(photo);
      }
    } else if (laid) {
      clear();
    }
    drawOverlay();
  });

  function open(photo: Photo) {
    if (laid) { lay(photo); return; }
    held = photo;
    refresh();
  }

  const showCaptures = () => viewer.showCaptures(flights.checked || peeking || playing);
  const strip = new Strip(photos, {
    onSeek(at, plays) {
      lift();
      playing = plays;
      document.body.classList.toggle('playing', playing);
      showCaptures();
      viewer.rideTo(at);
      const photo = photos[Math.round(at)]!;
      if (photo !== held) open(photo);
      for (const ahead of photos.slice(Math.round(at) + 1, Math.round(at) + 6)) new Image().src = ahead.full;
    },
    onStop() {
      playing = false;
      document.body.classList.remove('playing');
      showCaptures();
      viewer.endRide();
      refresh();
    },
    onPeek(photo, x) {
      peeking = photo !== null && !laid;
      showCaptures();
      viewer.hoverPhoto(photo);
      peek.hidden = !photo;
      if (!photo) return;
      peek.querySelector('img')!.src = photo.thumb;
      peek.querySelector('b')!.textContent = photo.id;
      peek.querySelector('span')!.textContent = `${Math.round(photo.position.y)} m up`;
      const { width, height } = peek.getBoundingClientRect();
      const left = Math.min(Math.max(x - width / 2, 8), innerWidth - width - 8);
      peek.style.translate = `${left}px ${element('#console').getBoundingClientRect().top - height - 12}px`;
    },
  });

  // The numbers count up as the scene appears.
  const facts = [tower.source === 'made-up' ? 'placeholder photos' : 'photos', 'points', 'tall'].map((name) => {
    const fact = document.createElement('span');
    const value = document.createElement('b');
    fact.append(value, name);
    return { fact, value };
  });
  element('#facts').replaceChildren(...facts.map(({ fact }) => fact));

  const file = clean ? cleanDownload : download;
  const link = element<HTMLAnchorElement>('#download');
  link.hidden = !file;
  if (file) link.href = towerFileUrl(BASE, file);
  showModel(material.value);
  // Pointing at a choice is reason enough to get its model.
  element('#material').addEventListener('pointerenter', () => viewer.fetchModel());
  element('h1').addEventListener('pointerenter', () => scramble(element('#wordmark'), 'BEST VIEW'));

  flights.addEventListener('change', showCaptures);
  lamp.addEventListener('change', () => viewer.setLampStrength(lamp.checked ? 1 : 0));
  ruled.addEventListener('change', () => {
    viewer.measuring = ruled.checked;
    document.body.classList.toggle('measuring', ruled.checked);
    document.body.classList.remove('measured');
    ruler.clear();
    joinRings();
  });

  panel.onFly = () => material.choose(-1);
  panel.onBack = () => material.leave();
  panel.onOpen = open;
  const zoom = new Zoom();
  panel.onCloser = (photo, place) => zoom.open(photo, place);
  const release = () => {
    if (laid) material.leave();
    held = null;
    refresh();
  };
  panel.onRelease = release;

  /** Opens the photo taken before or after the one on screen. */
  const step = (by: number) => {
    const next = panel.photo && photos[photos.indexOf(panel.photo) + by];
    if (next) open(next);
  };
  const keys: Record<string, () => void> = {
    ArrowLeft: () => step(-1),
    ArrowRight: () => step(1),
    Escape: () => {
      if (playing) strip.stop();
      else if (ruled.checked) ruled.click();
      else release();
    },
    f: () => material.choose(-1),
    l: () => lamp.click(),
    m: () => ruled.click(),
    p: () => flights.click(),
    1: () => material.choose(0),
    2: () => material.choose(hasModel ? 1 : -1),
    3: () => material.choose(-1),
    ' ': () => strip.toggle(),
  };
  addEventListener('keydown', (event) => {
    const onButton = event.key === ' '
      && (event.target instanceof HTMLButtonElement || event.target instanceof HTMLInputElement);
    if (document.body.classList.contains('loading') || onButton || event.metaKey || event.ctrlKey || event.altKey || document.querySelector('dialog[open]')) return;
    const act = keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (!act) return;
    event.preventDefault();
    act();
  });

  return {
    onLoad: (share: number) => viewer.setLoaded(share),
    stop: () => viewer.stop(),
    enter(scan: Scan) {
      viewer.enter(scan);
      // Picks the photo for the view the opening ends with, so that it is there in time.
      const [view, target] = viewer.last;
      seen = { view, target };
      refresh();
    },
  };
}

load().catch((error: Error) => {
  console.error(error);
  panel.say(import.meta.env.DEV ? error.message : 'The tower could not be loaded. Check your connection, then reload the page.');
  document.body.classList.remove('loading');
  document.body.classList.add('failed');
});
