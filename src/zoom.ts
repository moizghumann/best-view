import type { Photo } from './data/poses.ts';

const MOST = 16;

/** One photo over the whole window. Scroll or pinch to zoom in on a spot, drag to move. */
export class Zoom {
  private readonly dialog = document.getElementById('zoom') as HTMLDialogElement;
  private readonly image = this.dialog.querySelector('img')!;
  private scale = 1;
  private x = 0;
  private y = 0;
  private byKeyboard = false;

  constructor() {
    const { dialog } = this;
    dialog.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.zoomAt(event.clientX, event.clientY, Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0025)));
    }, { passive: false });
    // The browser hands the focus back to the photo. That needs a frame only for the keyboard.
    dialog.addEventListener('close', () => {
      if (!this.byKeyboard) (document.activeElement as HTMLElement | null)?.blur();
    });
    let moved = 0;
    dialog.addEventListener('pointerdown', (event) => {
      if (event.target instanceof HTMLButtonElement) return;
      dialog.setPointerCapture(event.pointerId);
      moved = 0;
    });
    dialog.addEventListener('pointermove', (event) => {
      if (!dialog.hasPointerCapture(event.pointerId)) return;
      moved += Math.abs(event.movementX) + Math.abs(event.movementY);
      this.x += event.movementX;
      this.y += event.movementY;
      this.place();
    });
    dialog.addEventListener('click', (event) => {
      if (moved > 4 || event.target instanceof HTMLButtonElement) return;
      if (this.scale > 1) this.reset(); else this.zoomAt(event.clientX, event.clientY, 3);
    });
  }

  open(photo: Photo, words: string) {
    this.byKeyboard = document.activeElement?.matches(':focus-visible') ?? false;
    this.image.src = photo.full;
    if (photo.original) void this.sharpen(photo.original, photo.full);
    this.image.alt = words;
    this.dialog.querySelector('p')!.textContent = words;
    this.reset();
    this.dialog.showModal();
  }

  /** Swaps in the photo as the drone saved it, once it is ready to draw. */
  private async sharpen(original: string, shown: string) {
    const loader = new Image();
    loader.src = original;
    if (!await loader.decode().then(() => true, () => false)) return;
    if (this.dialog.open && this.image.src.endsWith(shown)) this.image.src = original;
  }

  private zoomAt(clientX: number, clientY: number, by: number) {
    const next = Math.min(Math.max(this.scale * by, 1), MOST);
    const [cx, cy] = [clientX - innerWidth / 2, clientY - innerHeight / 2];
    this.x = cx - (cx - this.x) * next / this.scale;
    this.y = cy - (cy - this.y) * next / this.scale;
    this.scale = next;
    this.place();
  }

  private reset() {
    this.scale = 1;
    this.place();
  }

  private place() {
    // Keep part of the photo in the middle of the window, however far it is dragged.
    const [mx, my] = [innerWidth / 2 * (this.scale - 1), innerHeight / 2 * (this.scale - 1)];
    this.x = Math.min(Math.max(this.x, -mx), mx);
    this.y = Math.min(Math.max(this.y, -my), my);
    this.image.style.transform = `translate(${this.x}px, ${this.y}px) scale(${this.scale})`;
    this.dialog.classList.toggle('near', this.scale > 1);
  }
}
