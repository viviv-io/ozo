// Push 2 in senes, the browser side: Web MIDI (both Push ports, push-mapper's adapter and map), the mode and conflict
// checks, the LED loop and the WebUSB display loop. One session per page, kept on globalThis so a hot update or a
// second mount never opens the device twice. Nothing here starts on its own: connect() and connectDisplay() run from
// a click. Nothing is sent that could change the device's firmware or settings: LED and palette messages and the
// documented Set MIDI Mode only (push-mapper refuses any other SysEx).
import {
  ControlMapper, Push2Display, Push2FramePacer, Push2LedFrame, Push2ModeTracker, WebMidiAdapter, encodePush2Frame,
  isPush2UserPress, push2ManualMap, push2Verdict, type MidiAccessLike, type MidiAccessRequester, type Push2Mode,
  type Push2Verdict, type RawMidiEvent, type UsbLike,
} from '@quasar/push-mapper';
import { PalettePlan } from './colors';
import { Push2Controller, type SenesExtras, type SenesModel } from './controller';
import { H, W, drawDisplay, writeLeds } from './render';

export interface Push2Status {
  /** Web MIDI: not asked yet, asking, connected, or a plain reason it isn't. */
  midi: 'off' | 'asking' | 'on' | 'unsupported' | 'denied' | 'absent' | 'error';
  sysex: boolean;
  mode: Push2Mode;
  liveRunning: boolean | null;
  verdict: Push2Verdict | null;
  display: Push2Display['status'];
  /** True while this window drives Push (another senes window may own it instead). */
  attached: boolean;
  message: string;
}

export interface AttachOptions {
  reduceMotion: () => boolean;
  /** Track level 0..1 for the display's meters. */
  level: (t: number) => number;
}

const LED_MS = 40;
const DISPLAY_FPS = 30;

export class Push2Session {
  status: Push2Status;
  private listeners = new Set<() => void>();
  private user: WebMidiAdapter | null = null;
  private live: WebMidiAdapter | null = null;
  private mapper = new ControlMapper(push2ManualMap());
  private tracker = new Push2ModeTracker();
  private plan = new PalettePlan(false);
  private frame: Push2LedFrame;
  private display: Push2Display;
  private pacer = new Push2FramePacer({ fps: DISPLAY_FPS, hidden: () => typeof document !== 'undefined' && document.hidden });
  private controller: Push2Controller | null = null;
  private model: SenesModel | null = null;
  private extras: SenesExtras | null = null;
  private opts: AttachOptions | null = null;
  private ledTimer: ReturnType<typeof setInterval> | null = null;
  private displayTimer: ReturnType<typeof setInterval> | null = null;
  private liveTimer: ReturnType<typeof setInterval> | null = null;
  private canvas: OffscreenCanvas | null = null;
  private frameBuf: Uint8Array | null = null;
  /** We switched the device to User mode, so we put it back on disconnect. */
  private switchedToUser = false;

  constructor(private readonly env: { requestMIDIAccess?: MidiAccessRequester | null; usb?: UsbLike | null; fetchLive?: () => Promise<boolean | null> } = {}) {
    this.frame = new Push2LedFrame((b) => this.user?.send(b));
    this.display = new Push2Display(env.usb ?? null);
    this.status = { midi: 'off', sysex: false, mode: 'unknown', liveRunning: null, verdict: null, display: this.display.status, attached: false, message: 'Push 2 not connected.' };
  }

  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit(patch: Partial<Push2Status> = {}) {
    const present = this.status.midi === 'on';
    const verdict = present ? push2Verdict({ present: true, mode: this.tracker.mode, liveRunning: this.status.liveRunning, displayBusy: this.display.status.state === 'busy' }) : null;
    const before = this.status.verdict?.state;
    this.status = { ...this.status, ...patch, mode: this.tracker.mode, verdict, display: this.display.status };
    this.status.message = this.status.verdict?.message ?? this.status.message;
    if (verdict?.state !== before) {
      // Not ours any more (Live mode, Live took it): forget what we lit so we redraw everything when it comes back.
      if (verdict?.state !== 'ready') { this.frame.forget(); this.plan.reset(); this.controller?.allNotesOff(); }
    }
    for (const f of this.listeners) f();
  }

  get controllerNow(): Push2Controller | null { return this.controller; }

  /* ---- MIDI ---- */

  /** Ask for Web MIDI (with SysEx for the LED palette and mode; without it if that's refused) and open Push's ports. */
  async connect(): Promise<Push2Status> {
    const request = this.env.requestMIDIAccess;
    if (!request) { this.emit({ midi: 'unsupported', message: 'This browser has no Web MIDI (Safari doesn\'t). Use Chrome or Edge for Push 2.' }); return this.status; }
    this.emit({ midi: 'asking', message: 'Asking for MIDI access…' });
    let access: MidiAccessLike | null = null, sysex = true;
    try { access = await request({ sysex: true }); } catch {
      sysex = false;
      try { access = await request({ sysex: false }); } catch (e) {
        const denied = e instanceof Error && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
        this.emit({ midi: denied ? 'denied' : 'error', message: denied ? 'MIDI access was refused. Allow MIDI for this page in the browser\'s site settings.' : `MIDI didn't open: ${e instanceof Error ? e.message : String(e)}` });
        return this.status;
      }
    }
    const shared: MidiAccessRequester = async () => access!;
    const names = [...access.inputs.values()].map((p) => p.name);
    const userPort = [...access.inputs.values()].find((p) => /push 2/i.test(p.name) && !/live port/i.test(p.name));
    const livePort = [...access.inputs.values()].find((p) => /push 2/i.test(p.name) && /live port/i.test(p.name));
    if (!userPort) { this.emit({ midi: 'absent', message: names.some((n) => /push/i.test(n)) ? 'Push 2\'s User port is missing.' : 'No Push 2 found. Plug it in and switch it on.' }); return this.status; }
    await this.disconnectMidi();
    this.user = new WebMidiAdapter({ requestAccess: shared, onRawMessage: (e) => this.onUser(e) });
    await this.user.request({ sysex });
    await this.user.connect({ inputId: userPort.id, preference: 'user' });
    if (livePort) {
      this.live = new WebMidiAdapter({ requestAccess: shared, onRawMessage: (e) => this.onLive(e) });
      await this.live.request({ sysex });
      await this.live.connect({ inputId: livePort.id, output: false });
    }
    this.plan.reset(sysex);
    this.tracker.reset();
    this.emit({ midi: 'on', sysex });
    await this.checkLive();
    this.liveTimer ??= setInterval(() => void this.checkLive(), 5000);
    // Nobody else has it and the person just asked to connect: put Push in User mode (the documented message only).
    if (sysex && this.status.liveRunning === false && this.tracker.mode !== 'user') this.setUserMode(true);
    this.startLeds();
    return this.status;
  }

  /** Switch Push between Live and User mode. Refused while Ableton Live is running (never fight Live for it). */
  setUserMode(on: boolean): boolean {
    if (!this.user || !this.status.sysex || this.status.liveRunning) return false;
    try { this.user.setUserMode(on); } catch { return false; }
    this.switchedToUser = on;
    return true;
  }

  private async checkLive(): Promise<void> {
    let running: boolean | null = null;
    try { running = await (this.env.fetchLive ?? fetchLiveRunning)(); } catch { running = null; }
    if (running !== this.status.liveRunning) this.emit({ liveRunning: running });
  }

  private onLive(e: RawMidiEvent): void {
    if (this.tracker.observe('live', e)) this.emit();
    if (isPush2UserPress(e)) this.userPressed();
  }

  private onUser(e: RawMidiEvent): void {
    const changed = this.tracker.observe('user', e);
    if (changed) this.emit();
    if (isPush2UserPress(e)) { this.userPressed(); return; }
    if (this.status.verdict?.state !== 'ready' || !this.controller) return;
    for (const ev of this.mapper.map(e)) this.controller.handle(ev);
  }

  /** The User button arrives on both ports; answer it once, and only when Live isn't there to answer it itself. */
  private lastUserPress = 0;
  private userPressed(): void {
    const t = Date.now();
    if (t - this.lastUserPress < 150) return;
    this.lastUserPress = t;
    if (this.status.liveRunning === false) this.setUserMode(this.tracker.mode !== 'user');
  }

  /* ---- senes ---- */

  /** This window drives Push from now on (call once senes is mounted, and again when it becomes the host). */
  attach(model: SenesModel, extras: SenesExtras, opts: AttachOptions): void {
    if (this.model === model && this.controller) { this.extras = extras; this.opts = opts; return; }
    this.controller?.allNotesOff();
    this.model = model; this.extras = extras; this.opts = opts;
    this.controller = new Push2Controller(model, extras);
    this.frame.forget();
    this.emit({ attached: true });
    this.startLeds();
    if (this.display.connected) this.startDisplay();
  }

  /** senes left, or this window is no longer the host: Push goes dark here (the other window can attach). */
  detach(): void {
    this.controller?.allNotesOff();
    this.controller = null; this.model = null; this.extras = null; this.opts = null;
    this.stopLeds();
    this.frame.clear();
    this.stopDisplay();
    this.emit({ attached: false });
  }

  private startLeds(): void {
    if (this.ledTimer || !this.controller || !this.user) return;
    this.ledTimer = setInterval(() => {
      if (this.status.verdict?.state !== 'ready' || !this.controller) return;
      const reduce = this.opts?.reduceMotion() ?? false;
      writeLeds(this.controller.leds(reduce), this.plan, this.frame, (b) => this.user?.send(b), reduce);
    }, LED_MS);
  }
  private stopLeds(): void { if (this.ledTimer) clearInterval(this.ledTimer); this.ledTimer = null; }

  /* ---- display ---- */

  /** From a click: the browser's WebUSB device picker, then frames at up to 30 fps while the page is visible. */
  async connectDisplay(): Promise<Push2Status> {
    await this.display.connect();
    this.emit();
    if (this.display.connected) this.startDisplay();
    return this.status;
  }

  private startDisplay(): void {
    if (this.displayTimer || !this.controller || typeof OffscreenCanvas === 'undefined') return;
    this.canvas ??= new OffscreenCanvas(W, H);
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    this.displayTimer = setInterval(() => {
      if (!this.controller || !this.model || !this.extras || !this.display.connected) return;
      if (!this.pacer.tick(performance.now())) return;
      drawDisplay(ctx, this.model, this.controller, this.extras, this.opts?.level ?? (() => 0));
      this.frameBuf = encodePush2Frame(ctx.getImageData(0, 0, W, H).data, this.frameBuf ?? undefined);
      void this.display.send(this.frameBuf).then((ok) => { if (!ok && !this.display.connected) { this.stopDisplay(); this.emit(); } });
    }, Math.floor(1000 / DISPLAY_FPS / 2));
  }
  private stopDisplay(): void { if (this.displayTimer) clearInterval(this.displayTimer); this.displayTimer = null; }

  async disconnectDisplay(): Promise<void> { this.stopDisplay(); await this.display.disconnect(); this.emit(); }

  /* ---- leaving ---- */

  private async disconnectMidi(): Promise<void> {
    this.stopLeds();
    if (this.user) {
      this.frame.clear();
      if (this.switchedToUser && !this.status.liveRunning) { try { this.user.setUserMode(false); } catch { /* gone */ } }
      this.switchedToUser = false;
      await this.user.disconnect().catch(() => {});
    }
    await this.live?.disconnect().catch(() => {});
    this.user = null; this.live = null;
  }

  async disconnect(): Promise<void> {
    this.controller?.allNotesOff();
    if (this.liveTimer) clearInterval(this.liveTimer);
    this.liveTimer = null;
    await this.disconnectDisplay();
    await this.disconnectMidi();
    this.tracker.reset();
    this.emit({ midi: 'off', message: 'Push 2 not connected.' });
  }
}

/** Is Ableton Live running? The ozo server checks the process list (null when there's no server, e.g. a static build). */
export async function fetchLiveRunning(): Promise<boolean | null> {
  const r = await fetch('/api/push2/live', { cache: 'no-store' });
  if (!r.ok) return null;
  const j = (await r.json()) as { liveRunning?: boolean };
  return typeof j.liveRunning === 'boolean' ? j.liveRunning : null;
}

const G = globalThis as unknown as { __ozoPush2?: Push2Session };

/** The page's one Push 2 session. */
export function push2Session(): Push2Session {
  if (G.__ozoPush2) return G.__ozoPush2;
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { usb?: UsbLike; requestMIDIAccess?: (o?: { sysex?: boolean }) => Promise<unknown> }) : null;
  const midi = nav?.requestMIDIAccess ? ((o?: { sysex?: boolean }) => nav.requestMIDIAccess!(o) as Promise<MidiAccessLike>) : null;
  G.__ozoPush2 = new Push2Session({ requestMIDIAccess: midi, usb: nav?.usb ?? null });
  return G.__ozoPush2;
}
