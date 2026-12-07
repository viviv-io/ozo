// starfield sky: the events overlay (transparent, no sky). The event's short title, readable from across the room,
// and its halo-swarm helper (pixel mana P, seeded by the item) on one shared canvas at ≤ 30 fps. Clicking or tapping
// the label or the helper opens the item. Under Reduce Motion or Performance mode the event is a still glowing marker
// with the label. Tells native where the clickable rect is, so clicks pass through everywhere else.
import { DEFAULT_LOOK as GUY_LOOK, LOOKS, makeGuy, type Mood } from './creatures';
import { hash } from './director';
import { eventFrame, isOver, type SkyEvent } from './events';
import { post, sameRect } from './bridge';

const FPS = 30, GUY = 36;

export class EventsLayer {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D | null;
  private label: HTMLButtonElement;
  private helperHit: HTMLButtonElement;
  private marker: HTMLDivElement;
  private event: SkyEvent | null = null;
  private raf = 0;
  private last = 0;
  private still = false;
  private rect: [number, number, number, number] | null = null;

  constructor(host: HTMLElement, private onOpen: (e: SkyEvent) => void) {
    this.el = document.createElement('div');
    this.el.className = 'sky-events';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'sky-events-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.g = this.canvas.getContext('2d');
    this.marker = document.createElement('div');
    this.marker.className = 'sky-marker'; this.marker.hidden = true; this.marker.setAttribute('aria-hidden', 'true');
    this.label = document.createElement('button');
    this.label.type = 'button'; this.label.className = 'sky-label'; this.label.hidden = true;
    this.helperHit = document.createElement('button');
    this.helperHit.type = 'button'; this.helperHit.className = 'sky-helper-hit'; this.helperHit.hidden = true; this.helperHit.tabIndex = -1;
    this.helperHit.setAttribute('aria-hidden', 'true');
    const open = () => { if (this.event) this.onOpen(this.event); };
    this.label.addEventListener('click', open); this.helperHit.addEventListener('click', open);
    this.el.append(this.canvas, this.marker, this.helperHit, this.label);
    host.append(this.el);
    document.addEventListener('visibilitychange', this.onVis);
    addEventListener('resize', this.redraw);
  }

  setStill(still: boolean) { if (still !== this.still) { this.still = still; this.redraw(); } }
  setEvent(e: SkyEvent | null) {
    this.event = e;
    if (e) { this.label.textContent = e.title; this.label.setAttribute('aria-label', `${e.title}. Open it.`); this.label.title = e.title; }
    this.redraw();
  }
  get current() { return this.event; }
  dispose() {
    cancelAnimationFrame(this.raf); this.raf = 0;
    document.removeEventListener('visibilitychange', this.onVis); removeEventListener('resize', this.redraw);
    post({ type: 'hit', rect: null }); this.el.remove();
  }

  private onVis = () => { if (!document.hidden) this.redraw(); };
  private redraw = () => { if (!this.raf) this.raf = requestAnimationFrame(this.loop); };
  private loop = (now: number) => {
    this.raf = 0;
    const e = this.event, wall = Date.now();
    if (!e || isOver(e, wall)) { this.clear(); return; }
    if (document.hidden) return;
    if (!this.still) this.raf = requestAnimationFrame(this.loop);
    if (!this.still && now - this.last < 1000 / FPS - 2) return;
    this.last = now;
    this.draw(e, wall, now / 1000);
  };
  private clear() {
    this.label.hidden = true; this.helperHit.hidden = true; this.marker.hidden = true;
    this.fit(); this.g?.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.setRect(null);
  }
  private fit() {
    const k = Math.min(devicePixelRatio || 1, 2), d = document.documentElement;
    // The visible width (a page whose content overflows can widen the layout viewport past the screen on phones).
    const w = Math.min(this.el.clientWidth || innerWidth, d.clientWidth || innerWidth), h = Math.min(this.el.clientHeight || innerHeight, d.clientHeight || innerHeight);
    const W = Math.round(w * k), H = Math.round(h * k);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; this.canvas.style.width = `${w}px`; this.canvas.style.height = `${h}px`; }
    return { k, w, h };
  }
  private draw(e: SkyEvent, wall: number, t: number) {
    const { k, w, h } = this.fit();
    const f = eventFrame(e, wall, this.still);
    const g = this.g;
    // Label
    const L = this.label;
    L.hidden = false; // laid out from the start (the helper aims at it), shown as it fades in
    L.style.visibility = f.label.a <= 0.01 ? 'hidden' : 'visible';
    L.style.opacity = f.label.a.toFixed(3);
    // Kept inside the view (a long title near an edge slides in rather than running off).
    const lw = L.offsetWidth, lh = L.offsetHeight;
    const lx = Math.min(w - lw / 2 - 12, Math.max(lw / 2 + 12 + GUY * 1.5, f.label.x * w)), ly = Math.min(h - lh - 12, f.label.y * h);
    L.style.left = `${lx.toFixed(1)}px`; L.style.top = `${ly.toFixed(1)}px`;
    // Still marker (Reduce Motion, Performance): a glowing dot where the event is.
    this.marker.hidden = !this.still;
    if (this.still) { this.marker.style.left = `${lx}px`; this.marker.style.top = `${ly - 26}px`; }
    // Helper: flies in from the edge to just left of the label, and hovers there.
    const s = GUY;
    let hx = f.helper.x * w, hy = f.helper.y * h;
    {
      const ax = lx - lw / 2 - s * 0.75, ay = ly + lh / 2;
      const fx = f.helper.fromX * w, k = f.helper.fly;
      hx = fx + (ax - fx) * k; hy = ay + (1 - k) * h * 0.12;
    }
    if (g) {
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.canvas.width, this.canvas.height);
      if (f.helper.a > 0.01) {
        g.setTransform(k, 0, 0, k, 0, 0); g.globalAlpha = f.helper.a;
        const mood: Mood = this.still ? 'rest' : f.helper.mood;
        LOOKS[GUY_LOOK]!(g, hx, hy, s, this.still ? 2 : t, makeGuy(hash(e.itemId)), mood, f.helper.dir);
        g.globalAlpha = 1;
      }
    }
    const H = this.helperHit;
    H.hidden = f.helper.a <= 0.3;
    Object.assign(H.style, { left: `${hx - s}px`, top: `${hy - s}px`, width: `${s * 2}px`, height: `${s * 2}px` });
    // The clickable rect (label ∪ helper) for native.
    let r: [number, number, number, number] | null = null;
    if (f.label.a > 0.3) {
      const b = L.getBoundingClientRect();
      const x0 = Math.min(b.left, hx - s), y0 = Math.min(b.top, hy - s), x1 = Math.max(b.right, hx + s), y1 = Math.max(b.bottom, hy + s);
      r = [Math.round(x0), Math.round(y0), Math.round(x1 - x0), Math.round(y1 - y0)];
    } else if (!H.hidden) r = [Math.round(hx - s), Math.round(hy - s), s * 2, s * 2];
    this.setRect(r);
  }
  private setRect(r: [number, number, number, number] | null) {
    if (sameRect(r, this.rect)) return;
    this.rect = r; post({ type: 'hit', rect: r });
  }
}
