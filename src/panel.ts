import type { Photo } from './data/poses.ts';
import type { Measure } from './match/picker.ts';

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** The photo on the right. The old photo stays up until the new one is ready to draw. */
export class Panel {
  private readonly frame = element('frame');
  private readonly about = element('about');
  private readonly message = element('message');
  private readonly spot = element('spot');
  private readonly images = [...this.frame.querySelectorAll('img')] as [HTMLImageElement, HTMLImageElement];
  private front = 0;
  private wanted: Photo | null = null;
  private drawn: Photo | null = null;
  private measure: Measure | null = null;
  private held = false;

  onFly: (photo: Photo) => void = () => {};
  onLay: (photo: Photo) => void = () => {};
  onRelease: () => void = () => {};

  constructor() {
    element('fly').addEventListener('click', () => { if (this.drawn) this.onFly(this.drawn); });
    element('lay').addEventListener('click', () => { if (this.drawn) this.onLay(this.drawn); });
    element('release').addEventListener('click', () => this.onRelease());
  }

  setSource(text: string) {
    element('source').textContent = text;
  }

  /** Shows a sentence in place of a photo. */
  say(text: string) {
    this.wanted = this.drawn = null;
    this.images.forEach((image) => image.classList.remove('shown'));
    this.frame.removeAttribute('aria-busy');
    this.spot.hidden = true;
    this.about.hidden = true;
    this.message.textContent = text;
    this.message.hidden = false;
  }

  /** `held` means the person opened this photo, so it stays whatever the view does. */
  async show(photo: Photo, measure: Measure | null, held: boolean) {
    this.measure = measure;
    this.held = held;
    if (this.wanted === photo) {
      if (this.drawn === photo) this.describe(photo);
      return;
    }
    this.wanted = photo;
    if (this.drawn === photo) {                            // back to the one still on screen
      this.frame.removeAttribute('aria-busy');
      this.describe(photo);
      return;
    }

    this.frame.setAttribute('aria-busy', 'true');
    const loader = new Image();
    loader.src = photo.full;
    const loaded = await loader.decode().then(() => true, () => false);
    if (this.wanted !== photo) return;                     // the view moved on meanwhile
    if (!loaded) {
      this.say(`${photo.id} could not be loaded from ${photo.full}`);
      return;
    }

    const next = this.images[1 - this.front]!;
    next.src = photo.full;
    await next.decode().catch(() => undefined);
    if (this.wanted !== photo) return;
    this.images[this.front]!.classList.remove('shown');
    next.classList.add('shown');
    this.front = 1 - this.front;
    this.drawn = photo;
    this.message.hidden = true;
    this.frame.removeAttribute('aria-busy');
    this.describe(photo);
  }

  private describe(photo: Photo) {
    this.images[this.front]!.alt = `Drone photo ${photo.id}`;
    this.images[1 - this.front]!.alt = '';
    this.frame.style.aspectRatio = String(photo.aspect);
    this.about.hidden = false;
    element('name').textContent = photo.id;
    element('flight').textContent = String(photo.flight);
    element('angle').textContent = this.measure ? `${Math.round(this.measure.angle)}°` : 'Facing away';
    element('release').hidden = !this.held;
    const at = this.measure?.inPhoto;
    this.spot.hidden = !at;
    if (at) {
      this.spot.style.left = `${((at.x + 1) / 2) * 100}%`;
      this.spot.style.top = `${((1 - at.y) / 2) * 100}%`;
    }
  }
}
