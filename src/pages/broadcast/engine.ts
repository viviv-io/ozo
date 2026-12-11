// The broadcast engine: one per page (kept on globalThis so a hot update never makes a second one or cuts the sound).
//  - audio: two decks crossfading through the Space layers into a safety limiter, then a MediaStreamAudioDestination
//    (what is captured), meters (peak, RMS, L/R correlation) and an optional monitor to the speakers;
//  - picture: Holo (holo-arsenal Stage + Sequencer over the station's look pool) on its own WebGL canvas, drawn with the
//    overlays into one 1920×1080 canvas every frame; that canvas is what is captured. A stream may ask for a folof
//    preset instead (?folof=<id>, modules/folof/station.ts): it fades in over Holo (or lies over it, when see-through),
//    melds between presets and follows folof's control channel, all in the same frame loop;
//  - capture: MediaRecorder over canvas.captureStream(30) + the audio, chunks over a WebSocket to the station server,
//    restarted whenever the server asks (a new ffmpeg needs a new stream header);
//  - reports to the server every 2 s, a small JPEG of the output every 3 s (the dashboard's clean-feed preview), and a
//    reload every few hours, between tracks.
import { Prefs, Sequencer, Stage, get as getLook, list } from 'holo-arsenal';
import type { Effects } from '../../../modules/broadcast/chat/controller';
import type { FeedSettings } from '../../../modules/broadcast/feed';
import { OVERLAY_DEFAULTS } from '../../../modules/broadcast/layout';
import type { LookRow } from '../../../modules/broadcast/looks';
import type { NextSlot, PageReport } from '../../../modules/broadcast/types';
import { bugAlpha, Bursts, drawOverlay, H, NO_OWNER, W, type ListCard, type OverlayGlyph, type OverlayState, type OwnerVisuals } from './overlay';
import { OwnerFx, TAPE_WORKLET, type GenLike, type VoicesApi } from './ownerfx';
import { driftFirst, driftNeedsLovedPeers, isVoxelDefaultSeed, type DriftSettings } from '../../../modules/folof/drift';
import { ingestUrl, parseFolof, parseVirtual, seedFor, virtualSet, type VirtualOpts } from './virtual';
import { dashboardCaptureView, drawDashboardCapture, type DashboardCaptureView } from '../../../modules/broadcast/dashboardCapture';
import type { StationFolof } from '../../../modules/folof/station';
import { applyHide } from '../../../modules/broadcast/overlayPick';
import { parseOwner } from '../../../modules/broadcast/chat/owner';
import { pickStreamOut, STREAM_OUT_KEY, type ScreenState, type StreamOut, type StreamOutPick } from '../../../modules/broadcast/layout';
import { applyMonitor, MONITOR_KEY, monitorDefault } from './monitor';
import { buildSpace, correlation, type Space } from './space';
import { registerTap } from '../../../modules/bus/taps';
import { blendStep, densityAt, Evolver, fmDensityBias, genreName, morphScale, pickNext, resolveGenre, type BlendView } from '../../../modules/broadcast/blend';
import { rideBack, rideHold, rideStart, type PilotNow } from '../../../modules/broadcast/autopilot';
import { fmGenre } from '../../../modules/broadcast/fmGenres';
import { postEvent } from '../../../modules/folof/events';
import type { FmRadio } from '../../../modules/ozo-fm/engine';
import { engineGain, fmEngineLevels, readSound, rolePadEngine, sameSound, stationTune, type StreamSound } from '../../../modules/broadcast/sound';
import { MeterTap, type Level } from '../../../modules/broadcast/meterTap';
import { StreamMurum } from './murum';
import { StreamJam, type JamMusic } from './jam';
import { FxSlot } from '../../../modules/fx/slot';
import { EqSlot } from '../../../modules/eq/slot';

const XFADE = 6;
const FPS = 30;
const db = (x: number) => (x > 1e-9 ? 20 * Math.log10(x) : -120);
const getJson = async <T,>(p: string): Promise<T> => { const r = await fetch(p); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json() as Promise<T>; };

import { pickMime } from './engine-mime';
export { MIMES, pickMime } from './engine-mime';

interface Deck {
  slot: NextSlot; fade: GainNode; start: number; ending: boolean;
  el?: HTMLAudioElement; node?: AudioNode; gen?: { stop(): void; dispose(): void; steer(d: Record<string, number>, s?: number): void };
  /** Generate's voices station API (genres, sections, chip, vovov). */
  api?: VoicesApi;
  /** ozo fm's engine, when the genre blend plays fm's genres or the stream plays an ozo fm station. */
  fm?: FmRadio;
  /** The Generate strip (the stream cockpit): a gain between Generate and this deck's fade. */
  strip?: GainNode;
  /** Silent tap on the Generate strip for cockpit meters. */
  stripTap?: MeterTap;
  /** beleb on the Generate strip (sound.eq.strips.generate). */
  eq?: EqSlot;
  /** kerek on the Generate strip, after its EQ (sound.fx.generate). */
  fx?: FxSlot;
  /** The ozo fm station this deck plays (Tune in on the Streams page's grid), on fm's shared clock. */
  station?: { id: string; driver: { tick(): unknown; position(): { inStop: number; slot: { bar: number } }; stop(): void } };
  dispose(): void;
}

export class BroadcastEngine {
  readonly out: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private holoHost: HTMLDivElement;
  private holoCanvas: HTMLCanvasElement;
  private stage: Stage | null = null;
  /** The folof layer, when the stream asked for one (loaded on demand). */
  private folof: StationFolof | null = null;
  private seq: Sequencer | null = null;
  readonly ctx: AudioContext;
  private master: GainNode; private monitor: GainNode; private dest: MediaStreamAudioDestinationNode;
  private analyser: AnalyserNode; private anL: AnalyserNode; private anR: AnalyserNode;
  private songSpace: Space; private texSpace: Space;
  private decks: Deck[] = [];
  private bufL = new Float32Array(2048); private bufR = new Float32Array(2048);
  private raf = 0; private timers: ReturnType<typeof setInterval>[] = [];
  private ws: WebSocket | null = null; private wsTry = 0;
  private rec: MediaRecorder | null = null; private recGen = 0; private sendChain: Promise<void> = Promise.resolve();
  private recBytes: [number, number][] = [];
  private bursts = new Bursts();
  private screen: ScreenState = { card: null, upNext: null, monitor: null, monitorSeq: 0, viewers: { total: null, sim: false }, twitch: null, sink: null, sinkSeq: 0 };
  /** "Hear it here": the output to this machine's speakers. */
  monitorOn = false;
  private monitorSeen = 0; private monitorPending = 0;
  /** When the scene last changed (a new look or a card): the maker bug goes full bright for a moment. */
  private sceneAt = 0;
  private fx: Effects | null = null; private fxSeen = { look: 0, bursts: 0, flourishes: 0 };
  /** The owner's chat commands (owner.ts), applied here; and the tape on the output for !rewind. */
  readonly owner: OwnerFx;
  /** The genre blend (modules/broadcast/blend.ts): read from the station once a second; the evolver moves the genre
   *  through it on its own (through the owner's genre path: on a bar line, crossfaded). */
  blend: (BlendView & { station?: string | null }) | null = null;
  /** The stream's autopilot while it steers (modules/broadcast/autopilot.ts), else null: it rides folof's drift on the
   *  music's energy and lets a pinned look go; the blend it plays comes with the blend itself. */
  pilot: PilotNow | null = null;
  private pilotDrift: DriftSettings | null = null; private pilotRideAt = 0;
  /** The music's energy, 0..1, smoothed over several seconds (the meter's level). */
  private energy = 0;
  readonly evolver = new Evolver();
  private blendSeenGenre: string | null = null; private blendReportAt = 0;
  private tape: AudioWorkletNode | null = null;
  /** beleb (sound.eq): on the master before the tape and limiter, and on the murum and Generate strips. A plain wire until
   *  a state has a band that acts. */
  private eqMaster: EqSlot | null = null;
  /** kerek on the master bus (sound.fx.master), after master EQ and before the tape/limiter. */
  private fxMaster: FxSlot | null = null;
  private eqMurum: EqSlot | null = null;
  private fxMurum: FxSlot | null = null;
  private frozen: HTMLCanvasElement | null = null;
  private ownerView: OwnerVisuals = NO_OWNER;
  /** The stream mix played out to its own device (BlackHole 2ch for the capture), apart from "Hear it here", which
   *  stays on the system default output. Until a device is set the element stays paused: never onto the speakers. */
  private outEl: HTMLAudioElement & { setSinkId?(id: string): Promise<void> };
  streamOut: StreamOut = { device: null, needsPermission: false, blackhole: false, devices: [], error: null };
  private sinkSeen = 0;
  settings: FeedSettings | null = null;
  looks: LookRow[] = [];
  private onAirIds = new Set<string>();
  private meter = { peak: -120, rms: -120, clipAt: 0, silentSince: 0, corr: null as number | null };
  private frames = 0; private fps = 0; private lastFrame = 0;
  readonly loadedAt = Date.now();
  /** A short random id for this page, so the event log can tell two broadcast pages apart. */
  readonly pageId = Math.random().toString(36).slice(2, 7);
  /** Set when the virtual station opened this page for one of its streams (virtual.ts): its own look, its own ingest. */
  readonly virtual: VirtualOpts | null = parseVirtual(location.hash.split('?')[1] ?? '');
  /** Starfield dashboard region panel (canvas capture source); null when off. */
  private dashCapture: DashboardCaptureView | null = null;
  reloadHours = 4;
  running = false;
  wanted = false;
  takenOver = false;
  prefer: 'mp4' | 'webm' | null = null;
  private listeners = new Set<() => void>();
  private disposed = false;
  private untap: () => void = () => {};

  constructor() {
    this.out = document.createElement('canvas'); this.out.width = W; this.out.height = H;
    this.g = this.out.getContext('2d', { alpha: false })!;
    // Holo renders on its own canvas, sized 1920×1080 in CSS and kept off screen; the Stage renders at about 2/3 of
    // that (soft looks need less), and the frame is scaled up into the output canvas.
    this.holoHost = document.createElement('div');
    Object.assign(this.holoHost.style, { position: 'fixed', left: '-30000px', top: '0', width: `${W}px`, height: `${H}px`, pointerEvents: 'none' });
    this.holoCanvas = document.createElement('canvas');
    Object.assign(this.holoCanvas.style, { width: `${W}px`, height: `${H}px` });
    this.holoHost.append(this.holoCanvas); document.body.append(this.holoHost);

    this.ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'playback' });
    this.ctx.onstatechange = () => this.emit();
    const c = this.ctx;
    this.master = c.createGain();
    const limiter = c.createDynamicsCompressor();
    limiter.threshold.value = -1.5; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.002; limiter.release.value = 0.15;
    this.analyser = c.createAnalyser(); this.analyser.fftSize = 2048; this.analyser.smoothingTimeConstant = 0.55;
    this.anL = c.createAnalyser(); this.anR = c.createAnalyser(); this.anL.fftSize = this.anR.fftSize = 2048;
    const split = c.createChannelSplitter(2);
    this.dest = c.createMediaStreamDestination();
    // The stream mix as a tap for capture and recording (modules/bus): read-only, the station's audio is unchanged.
    this.untap = registerTap('broadcast.stream', 'Broadcast stream mix', () => this.dest.stream);
    this.monitor = c.createGain(); this.monitor.gain.value = 0;
    this.outEl = new Audio(); this.outEl.autoplay = false;
    this.eqMaster = new EqSlot(c);
    this.fxMaster = new FxSlot(c);
    // master → EQ → FX → limiter (FX is a plain wire until sound.fx.master has slots)
    this.master.connect(this.eqMaster.input); this.eqMaster.output.connect(this.fxMaster.input); this.fxMaster.output.connect(limiter);
    // the tape for !rewind sits between the master FX and the limiter, once its worklet loads (until then, and if it never
    // does, the mix goes straight on: the stream never waits on it)
    const url = URL.createObjectURL(new Blob([TAPE_WORKLET], { type: 'text/javascript' }));
    void c.audioWorklet.addModule(url).then(() => {
      const tape = new AudioWorkletNode(c, 'ozo-tape', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
      const fxOut = this.fxMaster!.output; fxOut.disconnect(limiter); fxOut.connect(tape).connect(limiter); this.tape = tape;
    }).catch(() => { /* no rewind */ }).finally(() => URL.revokeObjectURL(url));
    limiter.connect(this.dest);
    this.outEl.srcObject = this.dest.stream; limiter.connect(this.analyser); limiter.connect(split); limiter.connect(this.monitor).connect(c.destination);
    split.connect(this.anL, 0); split.connect(this.anR, 1);
    this.songSpace = buildSpace(c, 'song'); this.texSpace = buildSpace(c, 'texture');
    this.songSpace.output.connect(this.master); this.texSpace.output.connect(this.master);
    this.owner = new OwnerFx({
      gen: () => (this.decks.filter((d) => !d.ending).at(-1)?.gen as GenLike | undefined) ?? null,
      api: () => this.decks.filter((d) => !d.ending).at(-1)?.api ?? null,
      skip: () => this.skip(),
      goLook: (id) => { if (this.onAirIds.has(id) && this.seq && this.stage) this.seq.go(id, 'owner', this.stage.bus.features); },
      pulse: (a) => this.stage?.bus.pulse(a),
      bursts: this.bursts,
      look: () => { const l = this.stage?.look; return { hue: l?.hue ?? 0, speed: l?.speed ?? 1, intensity: l?.intensity ?? 1 }; },
      setLook: (l) => this.stage?.setLook(l),
      params: () => (this.stage?.params('a') as Record<string, number> | null) ?? null,
      setParams: (p) => this.stage?.setParams('a', p as never),
      rewind: (bar) => { if (!this.tape) return false; this.tape.port.postMessage({ type: 'rewind', bar }); return true; },
      note: (level, msg) => this.event(level, msg),
    });
  }

  subscribe(f: () => void) { this.listeners.add(f); return () => { this.listeners.delete(f); }; }
  private emit() { this.listeners.forEach((f) => f()); }

  // ---------- start ----------
  /** Starts the sound and the picture. Needs a click unless the browser allows autoplay (the station's Chrome does). */
  private starting: Promise<boolean> | null = null;
  start(): Promise<boolean> { return (this.starting ??= this.begin().then((ok) => { if (!ok) this.starting = null; return ok; })); }
  private async begin(): Promise<boolean> {
    await this.ctx.resume().catch(() => {});
    if (this.ctx.state !== 'running') return false;
    this.running = true;
    let stored: string | null = null; try { stored = localStorage.getItem(MONITOR_KEY); } catch { /* private mode */ }
    if (this.virtual) {
      // a virtual stream: silent here (its sound goes only into the recorder), its own genre from the first Generate
      applyMonitor(this.monitor.gain, this.ctx.currentTime, false); this.monitorOn = false;
      if (this.virtual.genre) this.owner.genre = this.virtual.genre;
    } else {
      this.setMonitor(monitorDefault(location.hash.split('?')[1] ?? '', stored));
      // ?devices=1 (the station's own window, which grants it): ask for device names at start instead of on a click
      void this.findStreamOut(new URLSearchParams(location.hash.split('?')[1] ?? '').get('devices') === '1');
      navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.findStreamOut());
    }
    this.startHolo();
    const fo = this.virtual ?? parseFolof(new URLSearchParams(location.hash.split('?')[1] ?? ''));
    if (fo.folof) void this.setFolof(fo.folof, fo.folofControl, fo.drift).then((say) => this.event('folof', say));
    await this.refresh();
    void this.playNext(2);
    this.raf = requestAnimationFrame(this.loop);
    this.timers.push(setInterval(() => this.schedule(), 250));
    this.timers.push(setInterval(() => this.sendReport(), 2000));
    this.timers.push(setInterval(() => void this.postMeters(), 250)); // Streams cockpit live strip meters
    if (!this.virtual) this.timers.push(setInterval(() => void this.sendFrame(), 3000)); // the main station's preview only
    else {
      this.timers.push(setInterval(() => void this.sendThumb(), 3000)); // a virtual stream's thumbnail, for the Streams page
      void this.refreshDashCapture();
      this.timers.push(setInterval(() => void this.refreshDashCapture(), 4000));
    }
    this.timers.push(setInterval(() => void this.refresh(), 10_000));
    this.timers.push(setInterval(() => void this.pollChat(), 1000));
    this.timers.push(setInterval(() => void this.pollBlend(), 1000));
    this.timers.push(setInterval(() => void this.pollSound(), 1000));
    void this.pollSound();
    // ozo fm's stations and glyphs and the viewers' cheat sheet, for Now Playing and the list cards (small, loaded once)
    void Promise.all([import('../../../modules/ozo-fm/stations'), import('../../../modules/ozo-fm/glyphs'), import('../../../modules/broadcast/chat/cheatsheet')]).then(([a, b, c]) => { this.stationsMod = a; this.glyphsMod = b; this.sheetMod = c; }).catch(() => {});
    // a hidden tab gets no animation frames: keep drawing on a timer (slowed, but the capture doesn't freeze outright)
    this.timers.push(setInterval(() => { if (document.hidden) this.frame(performance.now()); }, 1000 / FPS));
    this.connect();
    this.emit();
    return true;
  }

  /** run.ts scan: every look on air in turn, SCAN_MS each; the reports carry each look's picture luma. */
  private scanning = false;
  private startScan() {
    const ids = [...this.onAirIds].sort(); if (!ids.length || !this.seq || !this.stage) return;
    this.scanning = true; this.seq.opts.advance = 'off'; let i = 0;
    const step = () => {
      if (this.disposed || !this.stage || !this.seq) return;
      if (i >= ids.length) { this.send({ type: 'event', kind: 'scan-done', msg: String(ids.length) }); return; }
      const id = ids[i++];
      // a cut, not a meld, so each reading is that look alone; measured once it has settled
      this.stage.show(id); this.seq.current = id;
      setTimeout(() => { this.send({ type: 'event', kind: 'scan', msg: JSON.stringify({ id, ...this.picture() }) }); step(); }, 4500);
    };
    step();
  }
  private startHolo() {
    try {
      const dpr = globalThis.devicePixelRatio || 1;
      this.stage = new Stage(this.holoCanvas, { manual: true, scale: 0.67 / dpr, pixelBudget: 2_100_000, look: { watermark: false } });
      this.stage.bus.attach(this.analyser);
      const prefs = new Prefs(localStorage, 'ozo.broadcast:holo');
      this.seq = new Sequencer(this.stage, () => list().filter((d) => this.onAirIds.has(d.id)), prefs, { advance: 'both', seconds: 75, bars: 32, meldBars: 4, shuffle: true, favouritesOnly: false, meldMode: null, seed: seedFor(this.virtual, Date.now()) });
      this.seq.onChange = (id) => { this.sceneAt = performance.now(); this.send({ type: 'look', id }); this.emit(); };
    } catch (e) { this.event('warn', `Holo did not start: ${(e as Error).message}`); }
  }

  /** Show a folof preset as the picture (null: fade back to Holo). An already showing layer melds to the new preset;
   *  `control` (follow folof's channel) is set when the layer starts; `drift` (one line, null for none) starts its
   *  drift, or replaces a running layer's (left out: unchanged). Returns what happened, for the log. */
  async setFolof(preset: string | null, control = true, drift?: string | null): Promise<string> {
    const f = this.folof;
    if (!preset) { if (f && !f.leaving) { f.hide(); return 'folof: fading back to Holo'; } return 'folof: off'; }
    const m = await import('../../../modules/folof/station');
    if (this.disposed) return 'folof: the page has gone';
    if (!m.knownPreset(preset)) return `folof: no preset ${preset}`;
    if (this.folof && !this.folof.gone) {
      this.folof.show();
      if (this.folof.preset !== preset) this.folof.ask({ preset });
      if (drift !== undefined) this.folof.setDrift(drift);
      return `folof ${preset}: ${this.folof.preset === preset ? 'showing' : 'melding'}`;
    }
    this.folof?.dispose(); this.folof = null;
    try {
      const n = new m.StationFolof({ preset, control, drift: drift ?? null }, this.analyser, { w: W, h: H });
      // the log gets the command word only, never the rest of a line
      n.onLine = (line, from) => this.event('folof', `${from}: ${line.split(/\s/)[0]}`);
      n.onPreset = () => { this.sceneAt = performance.now(); this.emit(); };
      this.folof = n; this.sceneAt = performance.now(); this.emit();
      return `folof ${preset}: fading in${control ? ', following the control channel' : ''}${drift && n.drifting ? `, drifting (${drift})` : ''}`;
    } catch (e) { return `folof did not start: ${(e as Error).message}`; }
  }

  // ---------- server state ----------
  async refresh() {
    try {
      const f = await getJson<{ settings: FeedSettings }>('/api/broadcast/feed');
      this.settings = f.settings;
      this.songSpace.set(f.settings.space.on, f.settings.space.amount); this.texSpace.set(f.settings.space.on, f.settings.space.amount);
    } catch { /* keeps the last settings */ }
    try {
      const l = await getJson<{ looks: LookRow[] }>('/api/broadcast/looks');
      this.looks = l.looks; this.onAirIds = new Set(l.looks.filter((x) => x.onAir).map((x) => x.id));
      if (this.seq && !this.seq.current && this.onAirIds.size) this.seq.start(this.stage!.bus.features);
      // a virtual stream's pinned look, held (the rotation would move on after a while), except while the autopilot
      // steers: then the looks meld on by themselves, and the pin melds back in when you take over
      const pin = this.virtual?.look; if (pin && !this.pilot?.scenes && !this.virtual?.scan && this.seq && this.onAirIds.has(pin) && this.seq.current !== pin) this.seq.go(pin, 'virtual', this.stage!.bus.features);
      if (this.virtual?.scan && !this.scanning) this.startScan();
      // a look that went off air (the owner's toggle, or monetising) leaves the screen now
      if (this.seq?.current && !this.onAirIds.has(this.seq.current) && this.onAirIds.size) this.seq.next('off air', this.stage!.bus.features);
    } catch { /* keeps the last pool */ }
    try { const s = await getJson<{ settings: { reloadHours: number } }>('/api/broadcast/status'); this.reloadHours = s.settings.reloadHours; } catch { /* default */ }
  }
  private async pollChat() {
    try {
      const sc = await getJson<ScreenState>('/api/broadcast/screen');
      if (sc.card !== this.screen.card) this.sceneAt = performance.now();
      if (this.virtual) { this.screen = sc; return; } // a virtual stream keeps its own look: no relays, no chat effects
      // the dashboard flipped "Hear it here": apply it once (never undo a change this page just made)
      if (!this.monitorPending && sc.monitor !== null && sc.monitorSeq > this.monitorSeen) { this.monitorSeen = sc.monitorSeq; if (sc.monitor !== this.monitorOn) this.setMonitor(sc.monitor, 'station'); }
      // the dashboard picked the stream's output device: apply it once
      if (sc.sink && sc.sinkSeq > this.sinkSeen) { this.sinkSeen = sc.sinkSeq; void this.setStreamOut(sc.sink); }
      this.screen = sc;
    } catch { /* keeps the last card */ }
    try {
      const fx = await getJson<Effects>('/api/broadcast/chat/effects');
      const prev = this.fx; this.fx = fx;
      this.owner.take(fx.owner ?? []);
      if (fx.lookSeq !== this.fxSeen.look) {
        this.fxSeen.look = fx.lookSeq;
        // a folof look (`folof:<preset>`) melds the folof layer to it, starting the layer if the stream had none
        if (fx.look?.startsWith('folof:')) void this.setFolof(fx.look.slice(6)).then((say) => this.event('folof', `chat: ${say}`));
        else if (fx.look && this.onAirIds.has(fx.look) && this.seq) this.seq.go(fx.look, 'chat', this.stage!.bus.features);
      }
      const burst = this.settings?.overlay.bursts.on !== false;
      if (fx.bursts !== this.fxSeen.bursts) { const n = Math.min(3, fx.bursts - this.fxSeen.bursts); this.fxSeen.bursts = fx.bursts; if (n > 0 && prev) { this.stage?.bus.pulse(0.6); if (burst) this.bursts.fire(n); } }
      if (fx.flourishes !== this.fxSeen.flourishes) { const n = fx.flourishes - this.fxSeen.flourishes; this.fxSeen.flourishes = fx.flourishes; if (n > 0 && prev) { this.stage?.bus.pulse(1); if (burst) this.bursts.fire(2); } }
      if (!prev || prev.seq !== fx.seq) {
        this.stage?.setLook({ intensity: 1 + fx.intensity, speed: 1 + fx.speed, hue: fx.hue });
        const d = this.decks[this.decks.length - 1];
        d?.gen?.steer({ energy: Math.max(0.15, Math.min(0.9, 0.5 + fx.energy)) }, 20);
      }
    } catch { /* chat is optional */ }
  }

  // ---------- music ----------
  private loading = false;
  private async playNext(fadeIn = XFADE) {
    if (this.loading) return;
    this.loading = true;
    try { await this.loadNext(fadeIn); } finally { this.loading = false; }
  }
  private async loadNext(fadeIn: number) {
    let slot: NextSlot;
    try { slot = await getJson<NextSlot>('/api/broadcast/next'); } catch { slot = { kind: 'generate', seconds: 300, why: 'server unreachable', title: 'Generate' }; }
    const c = this.ctx, fade = c.createGain();
    fade.gain.setValueAtTime(0, c.currentTime); fade.gain.linearRampToValueAtTime(1, c.currentTime + fadeIn);
    let deck: Deck;
    // a tuned ozo fm station plays instead of the feed's next song
    if (slot.kind === 'song' && slot.url && !this.blend?.station) {
      const el = new Audio(); el.crossOrigin = 'anonymous'; el.preload = 'auto'; el.src = slot.url;
      const node = c.createMediaElementSource(el), gain = c.createGain();
      gain.gain.value = Math.pow(10, (slot.gainDb ?? 0) / 20);
      node.connect(gain).connect(fade).connect(this.songSpace.input);
      el.addEventListener('error', () => { this.event('warn', `could not play ${slot.title}: skipped`); this.endDeck(deck, 0.5); });
      deck = { slot, fade, start: c.currentTime, ending: false, el, node, dispose: () => { el.pause(); el.removeAttribute('src'); el.load(); node.disconnect(); gain.disconnect(); fade.disconnect(); } };
      this.decks.push(deck);
      try { await el.play(); } catch (e) { this.event('warn', `could not start ${slot.title}: ${(e as Error).message}`); }
      this.send({ type: 'playing', id: slot.id });
    } else {
      deck = { slot, fade, start: c.currentTime, ending: false, dispose: () => { fade.disconnect(); } };
      this.decks.push(deck);
      fade.connect(this.texSpace.input);
      const bs = this.blend?.settings, tuned = this.blend?.station ?? null;
      if (tuned) { await this.startStation(deck, fade, tuned); this.send({ type: 'playing', kind: 'generate' }); this.emit(); return; }
      if (bs?.on && bs.engine === 'fm') { await this.startFm(deck, fade); this.send({ type: 'playing', kind: 'generate' }); this.emit(); return; }
      try {
        const [{ Generator }, rows] = await Promise.all([import('../../../modules/generate/generator'), this.genIndex()]);
        const gen = new Generator({ index: rows, sink: null, context: () => this.ctx, primeMs: 1500 });
        await gen.play();
        // Generate plays into its own analyser and the speakers: move it into this deck instead
        // through the Generate strip (the stream cockpit), with its parts switched as the sound says
        const strip = c.createGain(); strip.gain.value = this.sound ? engineGain(this.sound, 'generate') : 1; deck.strip = strip;
        deck.stripTap = new MeterTap(c, strip);
        const eq = (deck.eq = new EqSlot(c, this.sound?.eq.strips.generate)); // beleb on the Generate strip
        const fx = (deck.fx = new FxSlot(c, this.sound?.fx.generate)); // then its effects
        const an = gen.flow.analyserNode; if (an) { an.disconnect(); an.connect(strip).connect(eq.input); eq.output.connect(fx.input); fx.output.connect(fade); }
        if (this.sound) gen.flow.setParts(this.sound.generate);
        deck.gen = gen as unknown as Deck['gen'];
        // the voices layer's station API: its genres, sections, chip tunes and vovov (stream caps: the 24/7 station)
        try { const { stationApi } = await import('../../../modules/generate/voices/api'); const api = stationApi(gen); api.setCapMode('stream'); deck.api = api as unknown as VoicesApi; if (this.virtual?.mood) api.mood(this.virtual.mood); }
        catch (e) { this.event('warn', `voices layer did not start: ${(e as Error).message}`); }
        // a genre the owner queued (else the last one they picked) plays from this Generate's start
        const q = this.fx?.queue?.id ?? null;
        this.owner.onGenerateStart(gen as unknown as GenLike, q, deck.api ?? null);
        if (q) void fetch('/api/broadcast/chat/queue', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => {});
        deck.dispose = () => { try { gen.stop(); gen.dispose(); } catch { /* gone */ } fade.disconnect(); deck.eq?.dispose(); deck.fx?.dispose(); };
        if (this.fx) gen.steer({ energy: Math.max(0.15, Math.min(0.9, 0.5 + this.fx.energy)) }, 0);
      } catch (e) { this.event('warn', `Generate did not start: ${(e as Error).message}`); }
      this.send({ type: 'playing', kind: 'generate' });
    }
    this.emit();
  }
  /** Generate's index, kept to sounds that are the owner's own (none yet, so it plays its own synth voices). */
  private async genIndex() {
    const own = (r: { rights: string; credit?: { rights?: string }; exclude?: string }) => !r.exclude && r.rights === 'yours' && r.credit?.rights === 'yours';
    try { const ix = await getJson<{ version: number; made: string; counts: object; rows: { rights: string }[] }>('/api/generate/index'); return { ...ix, rows: ix.rows.filter(own) } as never; }
    catch { return { version: 1, made: '', counts: { rows: 0, playable: 0, by_role: {}, excluded: {} }, rows: [] } as never; }
  }
  private remaining(d: Deck): number {
    if (d.el) { const dur = isFinite(d.el.duration) ? d.el.duration : (d.slot.seconds || 180); return d.el.ended ? 0 : dur - d.el.currentTime; }
    return d.slot.seconds - (this.ctx.currentTime - d.start);
  }
  private endDeck(d: Deck, secs = XFADE) {
    if (d.ending) return; d.ending = true;
    const t = this.ctx.currentTime;
    d.fade.gain.cancelScheduledValues(t); d.fade.gain.setValueAtTime(d.fade.gain.value, t); d.fade.gain.linearRampToValueAtTime(0, t + secs);
    setTimeout(() => { d.dispose(); this.decks = this.decks.filter((x) => x !== d); }, secs * 1000 + 300);
  }
  // ---------- the stream's sound (the stream cockpit: modules/broadcast/sound.ts) ----------
  /** The sound in force (null until the server answers: then every engine plays as built). */
  sound: StreamSound | null = null;
  private soundSeq = -1;
  /** murum under the music, mounted in the mix ahead of the limiter (so the capture and the stream output carry it). */
  private murum: StreamMurum | null = null;
  /** Jam on air (kekek in the cockpit): the jam voice on its own strip in the mix, made with the first batch. */
  private jam: StreamJam | null = null;
  /** Reads the sound once a second; applies it at once when it changed (the server's counter, or the content). */
  private async pollSound() {
    let r: StreamSound & { seq?: number };
    try { r = await getJson<StreamSound & { seq?: number }>('/api/broadcast/sound'); } catch { return; /* keeps the last */ }
    const s = readSound(r);
    if (r.seq === this.soundSeq && sameSound(s, this.sound)) return;
    this.soundSeq = r.seq ?? -1;
    this.applySound(s);
  }
  /** Every playing deck and murum follow the sound now: gains glide, off parts and engines stop sounding. */
  applySound(s: StreamSound) {
    const first = !this.sound;
    this.sound = s;
    for (const d of this.decks) {
      if (d.fm) this.soundFm(d.fm);
      if (d.strip) d.strip.gain.setTargetAtTime(engineGain(s, 'generate'), this.ctx.currentTime, 0.015);
      d.eq?.set(s.eq.strips.generate);
      d.fx?.set(s.fx.generate);
      const flow = (d.gen as unknown as { flow?: { setParts?(p: StreamSound['generate']): void } } | undefined)?.flow;
      flow?.setParts?.(s.generate);
    }
    this.eqMaster?.set(s.eq.master);
    this.fxMaster?.set(s.fx.master);
    if (!this.eqMurum) { this.eqMurum = new EqSlot(this.ctx); this.fxMurum = new FxSlot(this.ctx); this.eqMurum.output.connect(this.fxMurum.input); this.fxMurum.output.connect(this.master); }
    this.eqMurum.set(s.eq.strips.murum);
    this.fxMurum?.set(s.fx.murum);
    this.jam?.level(s);
    this.murum ??= new StreamMurum(this.ctx, this.eqMurum.input, (msg) => this.event('warn', msg));
    const was = this.murum.on;
    this.murum.apply(s);
    if (!first && was !== this.murum.on) this.event('sound', this.murum.on ? 'murum: fading in under the music' : 'murum: fading out');
  }
  /** One fm engine under the sound: the tune (layers, lead, blocked voices), the engine strips, Chords pad force and vovov. */
  private soundFm(fm: FmRadio) {
    const s = this.sound; if (!s) return;
    fm.setTune(stationTune(s));
    fm.setEngines(fmEngineLevels(s));
    fm.setPadEngine(rolePadEngine(s)); // Chords MIDI role → pad engine; live re-gate, no stream restart
    fm.setVox(s.vovov);
    fm.setEq(s.eq.strips); // beleb on fm's own-bus engines (pipip, wubuw, tumut, breaks, sasas, vovov)
    fm.setFx(s.fx); // then each one's effects (kerek)
    fm.setAutomation(s.automation); // EDM-style effect automation (modules/ozo-fm/automation.ts), from the next phrase
  }
  private async pollBlend() {
    let b: BlendView & { autopilot?: PilotNow | null; station?: string | null };
    try { b = await getJson<BlendView & { autopilot?: PilotNow | null; station?: string | null }>('/api/broadcast/blend?play=1'); } catch { return; /* keeps the last; off without one */ }
    const was = this.blend?.settings; this.blend = b;
    this.steerPilot(b.autopilot ?? null);
    this.retune();
    // the engine changed (Generate ⇄ fm genres) while the blend is on: crossfade into the other at once
    const want = b.settings.on && b.settings.engine === 'fm', had = Boolean(was?.on && was.engine === 'fm');
    const cur = this.decks.filter((d) => !d.ending).at(-1);
    if (was && want !== had && cur?.gen && Boolean(cur.fm) !== want) { this.event('blend', want ? 'genre blend: fm genres' : 'genre blend: Generate'); this.endDeck(cur); void this.playNext(); }
  }
  /** An ozo fm station (stations.ts) on this deck: fm's engine, joined where the shared clock says, following its
   *  stops; it plays until the stream is tuned elsewhere (no slot length of its own). */
  private async startStation(deck: Deck, fade: GainNode, id: string) {
    try {
      const [{ FmRadio }, st] = await Promise.all([import('../../../modules/ozo-fm/engine'), import('../../../modules/ozo-fm/stations')]);
      const sched = st.stationSchedule(id);
      if (!sched) { this.event('warn', `no ozo fm station ${id}`); return; }
      const fm = new FmRadio(); fm.attach(this.ctx, fade); this.soundFm(fm);
      const driver = new st.StationDriver(fm, sched);
      driver.onStop = (p) => this.section(p.slot.label.split(' · ')[0]!.replace(/^\d+% /, ''));
      driver.tune();
      await fm.play();
      deck.fm = fm; deck.station = { id, driver };
      deck.slot = { ...deck.slot, seconds: 1e9, title: st.stationById(id)?.title ?? id };
      deck.gen = { stop: () => fm.stop(), dispose: () => fm.dispose(), steer: () => {}, state: () => { const s2 = fm.state(); return { bar: s2.bar, tempo: s2.tempo }; } } as Deck['gen'];
      deck.dispose = () => { driver.stop(); fm.dispose(); setTimeout(() => { try { fade.disconnect(); } catch { /* gone */ } }, 500); };
      this.event('station', `ozo fm: ${st.stationById(id)?.title ?? id}`);
    } catch (e) { this.event('warn', `ozo fm station did not start: ${(e as Error).message}`); }
  }
  /** The stream was tuned elsewhere (a card, or Auto blend). Station to station stays on this engine and joins the
   *  new one where the clock says (no outro, no second engine). Leaving for the mix, or arriving from Generate or a
   *  song, crossfades on the playing bar. */
  private retuneAt = 0;
  private switching: string | null = null;
  private retune() {
    const want = this.blend?.station ?? null, cur = this.decks.filter((d) => !d.ending).at(-1);
    if (!cur || this.loading || (cur.station?.id ?? null) === want || performance.now() < this.retuneAt) return;
    if (!cur.station && !want) return;
    if (cur.station && cur.fm && want) { void this.switchStation(cur, want); return; }
    // a Generate or song deck has no bar line here: crossfade now; a station waits for its next bar
    let wait = 0;
    if (cur.station) { const p = cur.station.driver.position(); wait = Math.max(0, p.slot.bar - (p.inStop % p.slot.bar)); }
    this.retuneAt = performance.now() + wait * 1000 + XFADE * 1000;
    setTimeout(() => { if (cur.ending || this.disposed) return; this.endDeck(cur); void this.playNext(); }, wait * 1000);
  }
  /** Join another synced station on the engine already playing. */
  private async switchStation(deck: Deck, id: string) {
    if (!deck.fm || this.switching === id) return;
    this.switching = id;
    try {
      const st = await import('../../../modules/ozo-fm/stations');
      const sched = st.stationSchedule(id);
      if (!sched || deck.ending || this.disposed || this.switching !== id) return;
      const driver = new st.StationDriver(deck.fm, sched);
      driver.onStop = (p) => this.section(p.slot.label.split(' · ')[0]!.replace(/^\d+% /, ''));
      driver.tune();
      if (this.switching !== id || deck.ending) { driver.stop(); return; }
      deck.station = { id, driver };
      deck.slot = { ...deck.slot, seconds: 1e9, title: st.stationById(id)?.title ?? id };
      this.event('station', `ozo fm: ${deck.slot.title}`);
      this.emit();
    } catch (e) { this.event('warn', `ozo fm station did not start: ${(e as Error).message}`); }
    finally { if (this.switching === id) this.switching = null; }
  }
  /** The autopilot's hands on folof: takes the drift (following the music's sections) when it starts steering, rides
   *  its hold on the music's energy every 10 s (longer when quiet, shorter when busy), puts it back as it was when you
   *  take over. Everything here melds; nothing cuts. */
  private steerPilot(p: PilotNow | null) {
    const was = this.pilot; this.pilot = p;
    if (!was !== !p) this.event('autopilot', p ? 'autopilot: steering' : 'autopilot: you steer');
    const f = this.folof && !this.folof.gone ? this.folof : null;
    if (p?.folof && f) {
      const loved = (f.constructor as typeof StationFolof).loved();
      if (!this.pilotDrift) {
        const looks = f.driftSettings.looks.map((l) => ({ ...l }));
        // Never hand the early voxel/chrome seed back on take-over — treat as unset.
        this.pilotDrift = { ...f.driftSettings, looks: isVoxelDefaultSeed(looks) ? [] : looks };
        f.ask({ drift: rideStart({ ...f.driftSettings, looks }, loved) }); this.pilotRideAt = 0;
      } else if (driftNeedsLovedPeers(f.driftSettings.looks, loved)) {
        // Live recovery: voxel seed or leftover chrome-in-peers pool — rebalance without cutting.
        f.ask({ drift: rideStart({ ...f.driftSettings, on: true }, loved) });
      }
      const now = performance.now();
      if (now - this.pilotRideAt > 10_000) { this.pilotRideAt = now; f.ask({ drift: { hold: rideHold(this.energy) } }); }
    } else if (this.pilotDrift) {
      f?.ask({ drift: rideBack(this.pilotDrift) });
      this.pilotDrift = null;
    }
  }
  /** A Generate slot played by ozo fm's engine: at the blend's genre (else a pick from it), no travel of its own, into
   *  this deck's fade. The blend moves it with fm's genre meld. */
  private async startFm(deck: Deck, fade: GainNode) {
    try {
      const { FmRadio } = await import('../../../modules/ozo-fm/engine');
      const fm = new FmRadio(); fm.attach(this.ctx, fade); this.soundFm(fm);
      const b = this.blend!, s = b.settings, cur = this.evolver.state.current;
      const id = (cur && fmGenre(cur) ? cur : null) ?? pickNext(b.effective, null, [], 0, Math.random(), 'fm');
      const g = id ? fmGenre(id) : undefined;
      if (g) fm.setPuck(g.x, g.y);
      fm.setTravel(false);
      fm.setDensity(fmDensityBias(densityAt(s, performance.now() / 1000)));
      await fm.play();
      deck.fm = fm;
      deck.gen = { stop: () => fm.stop(), dispose: () => fm.dispose(), steer: () => {}, state: () => { const st = fm.state(); return { bar: st.bar, tempo: st.tempo }; } } as Deck['gen'];
      deck.dispose = () => { fm.dispose(); setTimeout(() => { try { fade.disconnect(); } catch { /* gone */ } }, 500); };
      if (id && id !== cur) { this.evolver.adopt(id, s, b.effective, 'start'); this.section(id); }
    } catch (e) { this.event('warn', `fm genres did not start: ${(e as Error).message}`); }
  }
  /** Tells folof (and anything on its bus) the music moved to a new genre, so the visuals change with it. */
  private sectionN = 0;
  private section(id: string) { try { postEvent({ type: 'section', at: this.ctx.currentTime, index: ++this.sectionN, name: genreName(id) }); } catch { /* no folof */ } }
  /** Density: the blend's setting, drifting; steered every few seconds (Generate glides, fm from its next phrase). */
  private densityAt = 0;
  private steerDensity(deck: Deck | undefined) {
    const b = this.blend, now = performance.now();
    if (!b?.settings.on || !deck || now - this.densityAt < 4000) return;
    this.densityAt = now;
    const d = densityAt(b.settings, now / 1000);
    if (deck.fm) deck.fm.setDensity(fmDensityBias(d)); else deck.gen?.steer({ density: d }, 4);
  }
  /** The blend's step: adopt a genre picked elsewhere, count bars while Generate plays, move when the hold is up. */
  private evolve() {
    const b = this.blend; if (!b) return;
    const s = b.settings, ev = this.evolver;
    const deck = this.decks.filter((d) => !d.ending).at(-1);
    // a tuned ozo fm station follows its own stops on the shared clock: the blend waits until the stream is back on
    // its own mix
    if (deck?.station) { deck.station.driver.tick(); return; }
    const gen = deck?.gen as unknown as GenLike | undefined;
    // the owner's genre (an on-air id) means fm's genre of that name while fm plays
    const owner = this.owner.genre && deck?.fm ? resolveGenre('fm', this.owner.genre) ?? this.owner.genre : this.owner.genre;
    const r = blendStep(ev, b, owner, this.blendSeenGenre, gen ? gen.state?.().tempo ?? 145 : null, performance.now());
    if (deck?.fm && owner !== this.blendSeenGenre && owner && owner === ev.state.current) { deck.fm.meldTo(owner, undefined, { scale: morphScale(s.morph) }); this.section(owner); }
    this.blendSeenGenre = r.seen; const next = r.move;
    if (next) {
      if (deck?.fm) { const plan = deck.fm.meldTo(next, undefined, { scale: morphScale(s.morph) }); this.event('blend', `genre blend → ${genreName(next)}: meld over ${plan ? plan.phrases * 2 : '?'} bars, then ${ev.state.hold} bars`); }
      else { this.owner.apply({ kind: 'genre', id: next }); this.event('blend', `genre blend → ${genreName(next)} for ${ev.state.hold} bars`); }
      this.section(next);
    }
    this.steerDensity(deck);
    const now = performance.now();
    if (s.on && now - this.blendReportAt > 2000) {
      this.blendReportAt = now; const st = ev.state;
      void fetch('/api/broadcast/blend/now', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ stream: this.virtual?.id ?? 'station', genre: st.current, held: Math.round(st.held * 10) / 10, hold: st.hold, by: st.by }) }).catch(() => {});
    }
  }
  private schedule() {
    const cur = this.decks[this.decks.length - 1];
    if (!this.running) return;
    this.evolve();
    if (!cur) { if (!this.loading) void this.playNext(); return; }
    if (cur.ending) return;
    if (this.remaining(cur) <= XFADE) {
      // a track boundary: the time for a scheduled reload, else crossfade into the next
      if (Date.now() - this.loadedAt > this.reloadHours * 3600_000) {
        this.event('reload', `scheduled reload after ${this.reloadHours} h`);
        this.endDeck(cur); setTimeout(() => location.reload(), XFADE * 1000 + 500);
        return;
      }
      this.endDeck(cur);
      void this.playNext();
    }
  }
  skip() { const cur = this.decks[this.decks.length - 1]; if (cur && !cur.ending) { this.endDeck(cur, 2); void this.playNext(2); } }
  /** "Hear it here" on or off: a click-free ramp, saved on this machine, and told to the station (so the dashboard
   *  shows it) unless the change came from the station. */
  setMonitor(on: boolean, from: 'page' | 'station' = 'page') {
    applyMonitor(this.monitor.gain, this.ctx.currentTime, on);
    this.monitorOn = on;
    try { localStorage.setItem(MONITOR_KEY, on ? '1' : '0'); } catch { /* private mode */ }
    this.emit();
    if (from !== 'page') return;
    this.monitorPending++;
    void fetch('/api/broadcast/monitor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on }) })
      .then((r) => r.json()).then((sc: ScreenState) => { this.monitorSeen = Math.max(this.monitorSeen, sc.monitorSeq); })
      .catch(() => {}).finally(() => { this.monitorPending--; });
  }
  /** The sound may be blocked until a click or key (browsers' autoplay rule): this resumes it, and starts the station
   *  if it hadn't started. True once sound runs. */
  async resume(): Promise<boolean> {
    await this.ctx.resume().catch(() => {});
    if (this.ctx.state === 'running' && !this.running) return this.start();
    return this.ctx.state === 'running';
  }
  // ---------- the stream mix's own output device ----------
  /** Lists the audio outputs and plays the stream mix to the saved pick, else BlackHole. ask: request the one-time
   *  audio permission that lets the browser show device names (needs a click). */
  async findStreamOut(ask = false): Promise<StreamOut> {
    const md = navigator.mediaDevices;
    try {
      if (!md?.enumerateDevices) throw new Error('this browser cannot list audio devices');
      let permErr: string | null = null;
      // Ask for mic so labels appear; if the OS/site blocks it, still list what we can and surface needsPermission.
      if (ask) {
        try { const s = await md.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop()); }
        catch (e) { permErr = (e as Error).message || 'microphone permission blocked'; }
      }
      const all = (await md.enumerateDevices()).filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
      const devices: StreamOutPick[] = all.map((d) => ({ id: d.deviceId, label: d.label }));
      const needsPermission = Boolean(permErr) || (devices.length > 0 && devices.every((d) => !d.label));
      let saved: StreamOutPick | null = null; try { saved = JSON.parse(localStorage.getItem(STREAM_OUT_KEY) ?? 'null'); } catch { /* none */ }
      this.streamOut = { ...this.streamOut, devices, needsPermission, blackhole: devices.some((d) => /blackhole/i.test(d.label)), error: permErr && needsPermission ? permErr : null };
      const pick = pickStreamOut(devices, saved);
      if (pick && pick.id !== this.streamOut.device?.id) {
        try { await this.playTo(pick); }
        catch (e) { this.streamOut = { ...this.streamOut, error: (e as Error).message }; }
      }
      if (!pick && this.streamOut.device && !devices.some((d) => d.id === this.streamOut.device!.id)) { this.outEl.pause(); this.streamOut.device = null; this.event('warn', 'stream audio device went away'); }
    } catch (e) { this.streamOut = { ...this.streamOut, error: (e as Error).message }; }
    this.emit();
    return this.streamOut;
  }
  private async playTo(pick: StreamOutPick) {
    const el = this.outEl;
    if (!el.setSinkId) throw new Error('this browser cannot pick an output device');
    await el.setSinkId(pick.id);
    await el.play();
    this.streamOut = { ...this.streamOut, device: pick, error: null };
    this.event('info', `stream audio to ${pick.label || 'the picked output'}`);
  }
  /** Picks the stream mix's device by hand (the page's Select, or the dashboard); saved on this machine. */
  async setStreamOut(pick: StreamOutPick) {
    try { localStorage.setItem(STREAM_OUT_KEY, JSON.stringify(pick)); } catch { /* private mode */ }
    try { await this.playTo(pick); } catch (e) { this.streamOut = { ...this.streamOut, error: (e as Error).message }; }
    this.emit();
  }
  /** Whether the browser is holding the sound back (needs a click or key). */
  get suspended() { return this.ctx.state !== 'running'; }

  // ---------- picture ----------
  private loop = (now: number) => { if (this.disposed) return; this.raf = requestAnimationFrame(this.loop); this.frame(now); };
  private frame(now: number) {
    if (this.lastFrame && now - this.lastFrame < 1000 / FPS - 2) return; // the capture is FPS; a faster paint only contends with the encoder
    const dt = this.lastFrame ? Math.min(0.1, (now - this.lastFrame) / 1000) : 1 / FPS; this.lastFrame = now;
    this.frames++;
    this.measure(now);
    const g = this.g;
    this.ownerView = this.owner.tick(now);
    if (this.ownerView.frozen && this.frozen) g.drawImage(this.frozen, 0, 0, W, H);
    else if (this.stage || this.folof) {
      try {
        const fo = this.folof;
        if (fo) fo.frame(now, dt);
        // Holo draws unless an opaque folof preset covers the whole frame (then the GPU runs one picture)
        if (this.stage && !fo?.covers) { this.stage.frame(now); this.seq?.tick(this.stage.bus.features, now); g.drawImage(this.holoCanvas, 0, 0, W, H); }
        else { g.fillStyle = '#05060a'; g.fillRect(0, 0, W, H); }
        if (fo && fo.mix > 0) { g.globalAlpha = fo.mix; g.drawImage(fo.canvas, 0, 0, W, H); g.globalAlpha = 1; }
        if (fo?.gone) { fo.dispose(); this.folof = null; this.emit(); }
        // !freeze holds this picture (the music keeps going); kept small, scaled back up
        if (this.ownerView.frozen) { const f = (this.frozen ??= Object.assign(document.createElement('canvas'), { width: W / 2, height: H / 2 })); f.getContext('2d')!.drawImage(this.out, 0, 0, W / 2, H / 2); }
      } catch { g.globalAlpha = 1; g.fillStyle = '#05060a'; g.fillRect(0, 0, W, H); }
    } else { g.fillStyle = '#05060a'; g.fillRect(0, 0, W, H); }
    if (!this.ownerView.frozen) this.frozen = null;
    const layout = this.layout();
    if (layout.bursts.on !== false) this.bursts.draw(g, dt);
    this.jam?.tick();
    drawOverlay(g, this.overlayState(), layout, this.bursts);
    if (this.virtual?.capture && this.dashCapture) drawDashboardCapture(g, this.dashCapture);
  }
  /** The overlay layout: the station's, with a virtual stream's own theme and lockup on top. */
  private layout() {
    const base = this.settings?.overlay ?? OVERLAY_DEFAULTS, v = this.virtual;
    return v ? applyHide({ ...base, theme: v.theme ?? base.theme, lockup: v.lockup ?? base.lockup }, v.hide) : base;
  }
  /** What Now Playing names while the music is made live: the ozo fm station (with its glyph), else the blend's genre.
   *  Read every frame, so a card, Auto blend, the autopilot or a viewer's !station shows up with no step of its own. */
  private onAirLabel(d: Deck): { label?: string; by?: 'station' | 'genre'; glyph?: OverlayGlyph | null } {
    if (d.station) { const i = this.stationsMod?.STATIONS.findIndex((x) => x.id === d.station!.id) ?? -1; return { label: d.slot.title, by: 'station', glyph: i >= 0 && this.glyphsMod ? this.glyphsMod.stationGlyph(d.station.id, 'A', i) : null }; }
    const cur = this.blend?.settings.on ? this.evolver.state.current : null;
    return d.slot.kind === 'generate' && cur ? { label: genreName(cur), by: 'genre' } : {};
  }
  /** The list card chat asked for (or the cheat sheet cycling in), built from the same sheet as the chat replies. */
  private listCard(): ListCard | null {
    const l = this.fx?.list; if (!l || l.until < Date.now() || !this.sheetMod) return null;
    const sh = this.sheetMod.sheet(this.looks.filter((x) => x.onAir)), m = this.stationsMod, gm = this.glyphsMod;
    const glyph = (id: string) => { const i = m?.STATIONS.findIndex((x) => x.id === id) ?? -1; return i >= 0 && gm ? gm.stationGlyph(id, 'A', i) : null; };
    if (l.kind === 'stations') return { title: 'stations', rows: sh.stations.map((x) => ({ label: x.title, hint: `!station ${x.word}`, glyph: glyph(x.id) })), foot: ['type !station and a name or a genre word'] };
    if (l.kind === 'looks') return { title: 'looks', rows: sh.looks.slice(0, 30).map((x) => ({ label: x })), foot: [sh.looks.length > 30 ? `and ${sh.looks.length - 30} more · type !look and a name` : 'type !look and a name'] };
    return { title: 'chat commands', rows: [
      ...sh.stations.slice(0, 14).map((x) => ({ label: x.title, hint: x.word, glyph: glyph(x.id) })),
    ], foot: [
      `looks: ${sh.looks.slice(0, 8).join(', ') || 'type !looks'}${sh.looks.length > 8 ? ', …' : ''} · vibes: ${sh.vibes.join(', ')}`,
      `!station <name> · !stations · !look <name> · !looks · !vibe <vibe> · !genre <name> · !vote <n> · !commands`,
    ] };
  }
  private stationsMod: typeof import('../../../modules/ozo-fm/stations') | null = null;
  private glyphsMod: typeof import('../../../modules/ozo-fm/glyphs') | null = null;
  private sheetMod: typeof import('../../../modules/broadcast/chat/cheatsheet') | null = null;
  overlayState(): OverlayState {
    const d = this.decks.find((x) => !x.ending) ?? this.decks[this.decks.length - 1];
    const id = this.seq?.current, row = id ? this.looks.find((l) => l.id === id) : null;
    const progress = d ? Math.max(0, Math.min(1, (this.ctx.currentTime - d.start) / Math.max(1, d.slot.seconds))) : 0;
    const t = new Date();
    const m = this.meter, level = Math.max(0, Math.min(1, (m.rms + 48) / 42));
    return {
      now: d ? { title: d.slot.title, kind: d.slot.kind, progress, ...this.onAirLabel(d) } : null,
      list: this.listCard(),
      // an opaque folof preset over most of the frame is the look (ours); a see-through one keeps Holo's credit on screen
      look: this.folof && this.folof.mix >= 0.5 && !this.folof.seeThrough ? { name: this.folof.name, original: true, credit: null }
        : row ? { name: row.name, original: row.cls === 'original', credit: row.cls === 'original' ? null : row.credit } : id ? { name: getLook(id)?.name ?? id, original: false, credit: null } : null,
      poll: this.fx?.overlay?.poll ?? null,
      steering: this.fx?.overlay?.text ?? null,
      upNext: this.fx?.queue?.name ?? this.screen.upNext,
      card: this.screen.card,
      bug: bugAlpha((performance.now() - this.sceneAt) / 1000),
      clock: `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`,
      viewers: this.screen.viewers ?? null, twitch: this.screen.twitch ?? null,
      level, wave: this.bufL, theme: this.virtual?.theme ?? this.fx?.theme ?? null, t: performance.now() / 1000,
      owner: { ...this.ownerView, toast: this.fx?.toast && this.fx.toast.until > Date.now() ? this.fx.toast.text : null },
      control: this.jam?.spot() ?? null,
    };
  }
  private measure(now: number) {
    this.anL.getFloatTimeDomainData(this.bufL); this.anR.getFloatTimeDomainData(this.bufR);
    let pk = 0, sq = 0;
    for (let i = 0; i < this.bufL.length; i++) { const a = Math.abs(this.bufL[i]), b = Math.abs(this.bufR[i]); pk = Math.max(pk, a, b); sq += this.bufL[i] * this.bufL[i] + this.bufR[i] * this.bufR[i]; }
    const m = this.meter, rms = db(Math.sqrt(sq / (2 * this.bufL.length)));
    m.peak = Math.max(db(pk), m.peak - 0.5); m.rms = rms;
    this.energy += (Math.max(0, Math.min(1, (rms + 48) / 42)) - this.energy) * 0.003;
    if (pk >= 0.989) m.clipAt = now;
    if (rms > -50) m.silentSince = 0; else if (!m.silentSince) m.silentSince = now;
    if (this.frames % 6 === 0) { const c = correlation(this.bufL, this.bufR); m.corr = c === null ? m.corr : m.corr === null ? c : m.corr * 0.7 + c * 0.3; }
  }

  // ---------- the station connection ----------
  private connect() {
    if (this.disposed || this.takenOver) return;
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) return; // one socket per page
    const ws = new WebSocket(this.virtual ? ingestUrl(this.virtual, this.pageId) : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/broadcast/ingest?page=${this.pageId}`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => { this.wsTry = 0; this.emit(); };
    ws.onmessage = (e) => {
      let m: { type: string; gen?: number; want?: boolean }; try { m = JSON.parse(String(e.data)); } catch { return; }
      if (m.type === 'hello') { this.wanted = Boolean(m.want); this.emit(); }
      else if (m.type === 'go' && typeof m.gen === 'number') { this.wanted = true; this.startRecorder(m.gen); }
      else if (m.type === 'stop') { this.wanted = false; this.stopRecorder(); }
      // the virtual station's watchdog: this look drew next to nothing, so move on to another one
      else if (m.type === 'next-look' && this.virtual && this.seq && this.stage) { this.event('warn', `look ${this.seq.current ?? '?'} drew next to nothing here: moving on`); this.seq.next('dark', this.stage.bus.features); }
      // the stream manager (Streams page): a picker changed, or an owner command for this stream only
      else if (m.type === 'set' && this.virtual) this.applySet(m as unknown as Record<string, unknown>);
      else if (m.type === 'owner' && this.virtual) this.applyOwner(String((m as { text?: unknown }).text ?? ''));
      // jam on air: the owner's notes from kekek in the cockpit, for the jam voice and the keys overlay
      else if (m.type === 'jam' && this.virtual) this.onJam(m);
    };
    ws.onclose = (ev) => {
      if (this.ws === ws) this.ws = null;
      this.stopRecorder(); this.emit();
      // 4000: another broadcast page took over; this one stays quiet (one output at a time)
      if (ev.code === 4000) { this.event('warn', 'another broadcast page took over'); this.takenOver = true; this.emit(); return; }
      if (!this.disposed) setTimeout(() => this.connect(), Math.min(10_000, 1000 * 2 ** this.wsTry++));
    };
  }
  get connected() { return this.ws?.readyState === WebSocket.OPEN; }
  private send(m: object) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }
  private event(kind: string, msg: string) { this.send({ type: 'event', kind, msg }); }

  get mime() { return this.rec?.mimeType ?? null; }
  private startRecorder(gen: number) {
    this.stopRecorder();
    const mime = pickMime((m) => MediaRecorder.isTypeSupported(m), this.prefer);
    const v = this.out.captureStream(FPS).getVideoTracks();
    const a = this.dest.stream.getAudioTracks();
    const opts = { mimeType: mime, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 160_000, videoKeyFrameIntervalDuration: 2000 } as MediaRecorderOptions;
    let rec: MediaRecorder;
    try { rec = new MediaRecorder(new MediaStream([...v, ...a]), opts); } catch (e) { this.event('warn', `recorder: ${(e as Error).message}`); return; }
    this.rec = rec; this.recGen = gen;
    let first = true;
    rec.ondataavailable = (e) => {
      if (!e.data.size || this.rec !== rec) return;
      const announce = first; first = false;
      // keep order: each chunk's bytes are read in turn before they are sent
      this.sendChain = this.sendChain.then(async () => {
        const buf = await e.data.arrayBuffer();
        if (this.rec !== rec || this.ws?.readyState !== WebSocket.OPEN) return;
        if (announce) this.send({ type: 'begin', gen, mime: rec.mimeType || mime });
        this.ws.send(buf);
        this.recBytes.push([Date.now(), buf.byteLength]);
        while (this.recBytes.length && this.recBytes[0][0] < Date.now() - 10_000) this.recBytes.shift();
      });
    };
    rec.onerror = (e) => this.event('warn', `recorder error: ${(e as unknown as { error?: Error }).error?.message ?? 'unknown'}`);
    rec.start(1000);
    this.emit();
  }
  private stopRecorder() {
    const r = this.rec; this.rec = null;
    if (r && r.state !== 'inactive') { try { r.stop(); } catch { /* stopped */ } r.stream.getTracks().forEach((t) => { if (t.kind === 'video') t.stop(); }); }
    this.emit();
  }

  // ---------- reports ----------
  report(): PageReport {
    const now = performance.now(), m = this.meter;
    const d = this.decks.find((x) => !x.ending) ?? this.decks[this.decks.length - 1];
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    const row = this.seq?.current ? this.looks.find((l) => l.id === this.seq!.current) : null;
    const bytes = this.recBytes.reduce((a, x) => a + x[1], 0), span = this.recBytes.length > 1 ? (this.recBytes[this.recBytes.length - 1][0] - this.recBytes[0][0]) / 1000 : 0;
    return {
      t: Date.now(), hidden: document.hidden, fps: this.fps,
      audio: { peakDb: Math.round(m.peak * 10) / 10, rmsDb: Math.round(m.rms * 10) / 10, clip: now - m.clipAt < 2000, silentFor: m.silentSince ? (now - m.silentSince) / 1000 : 0 },
      correlation: m.corr === null ? null : Math.round(m.corr * 100) / 100,
      heap: mem ? { usedMB: mem.usedJSHeapSize / 1e6, limitMB: mem.jsHeapSizeLimit / 1e6 } : null,
      now: d ? { title: d.slot.title, kind: d.slot.kind, endsIn: Math.max(0, this.remaining(d)), gainDb: d.slot.kind === 'song' ? d.slot.gainDb ?? 0 : 0 } : null,
      next: null,
      look: row ? { id: row.id, name: row.name, licence: row.licence } : null,
      folof: this.folof ? { preset: this.folof.preset, name: this.folof.name, mix: Math.round(this.folof.mix * 100) / 100, seeThrough: this.folof.seeThrough, drift: this.folof.drifting } : null,
      picture: this.picture(),
      space: this.settings?.space ?? { on: false, amount: 0.5 },
      loadedAt: this.loadedAt, reloadAt: this.loadedAt + this.reloadHours * 3600_000,
      recorder: this.rec ? { mime: this.rec.mimeType, state: this.rec.state, videoKbps: span > 1 ? (bytes * 8) / 1000 / span : 0 } : null,
      streamOut: this.streamOut,
      key: this.jamMusic().key,
    };
  }
  /** Mean luma and spread of the Holo layer and of the output, from 32×18 copies (cheap; every report). */
  private probe: CanvasRenderingContext2D | null = null;
  private picture(): PageReport['picture'] {
    try {
      this.probe ??= Object.assign(document.createElement('canvas'), { width: 32, height: 18 }).getContext('2d', { willReadFrequently: true });
      const g = this.probe; if (!g) return undefined;
      const stat = (src: CanvasImageSource) => {
        g.clearRect(0, 0, 32, 18); g.drawImage(src, 0, 0, 32, 18);
        const d = g.getImageData(0, 0, 32, 18).data; let s = 0, s2 = 0; const n = d.length / 4;
        for (let i = 0; i < d.length; i += 4) { const y = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; s += y; s2 += y * y; }
        const mean = s / n; return [Math.round(mean * 10) / 10, Math.round(Math.sqrt(Math.max(0, s2 / n - mean * mean)) * 10) / 10];
      };
      // the picture layer: folof's when it covers the frame (Holo isn't drawing then), else Holo's
      const [holoLuma, holoSpread] = this.folof?.covers ? stat(this.folof.canvas) : this.stage ? stat(this.holoCanvas) : [0, 0];
      const [outLuma, outSpread] = stat(this.out);
      return { holoLuma, holoSpread, outLuma, outSpread };
    } catch { return undefined; }
  }
  private lastFps = { t: performance.now(), frames: 0 };
  private sendReport() {
    const now = performance.now(); this.fps = Math.round(((this.frames - this.lastFps.frames) * 1000) / (now - this.lastFps.t)); this.lastFps = { t: now, frames: this.frames };
    this.send({ type: 'report', report: this.report() });
  }
  /** Live strip meters → POST /api/broadcast/sound/meters for the Streams cockpit (4×/s). */
  private async postMeters() {
    const meters = this.collectMeters();
    try {
      await fetch('/api/broadcast/sound/meters', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ meters }),
      });
    } catch { /* cockpit just shows no meters until a page is up */ }
  }
  /** Safe Starfield dashboard region: stream ids / platforms / viewer totals only (never targets or keys). */
  private async refreshDashCapture() {
    if (!this.virtual?.capture) { this.dashCapture = null; return; }
    try {
      const [streams, status] = await Promise.all([
        getJson<{ rows?: unknown[] }>('/api/streams').catch(() => ({ rows: [] })),
        getJson<{ viewers?: Parameters<typeof dashboardCaptureView>[0]['viewers'] }>('/api/broadcast/status').catch(() => ({})),
      ]);
      this.dashCapture = dashboardCaptureView({ rows: streams.rows as never, viewers: status.viewers as never, now: Date.now() });
    } catch { /* leave last panel */ }
  }
  private collectMeters(): Record<string, Level> {
    const out: Record<string, Level> = {};
    const deck = this.decks.find((d) => !d.ending && d.fm) ?? this.decks.find((d) => !d.ending);
    if (deck?.fm) Object.assign(out, deck.fm.engineMeters());
    const gen = this.decks.find((d) => !d.ending && d.stripTap);
    if (gen?.stripTap) out.generate = gen.stripTap.read();
    const mur = this.murum?.meter(); if (mur) out.murum = mur;
    if (this.jam) out.kekek = this.jam.meter();
    return out;
  }
  /** A picker on the Streams page: theme and lockup at once, the look by a meld, genre and mood on the next bar. */
  private applySet(raw: Record<string, unknown>) {
    const v = this.virtual; if (!v) return;
    const ch = virtualSet(v, raw), said: string[] = [];
    if ('theme' in ch || 'lockup' in ch) said.push(`theme ${v.theme ?? 'station'} · ${v.lockup ?? 'station'}`);
    if ('hide' in ch) said.push(v.hide.length ? `overlays hidden: ${v.hide.join(', ')}` : 'every overlay shows');
    if ('folof' in ch) void this.setFolof(v.folof ?? (v.drift ? driftFirst(v.drift) : null), v.folofControl, 'drift' in ch ? v.drift : undefined).then((say) => this.event('set', say));
    if ('drift' in ch && !('folof' in ch)) {
      // the drift alone: change the running layer's drift, or start folof on the drift's first look
      if (this.folof && !this.folof.leaving) said.push(this.folof.setDrift(v.drift) ? (v.drift ? `drift ${v.drift}` : 'drift off') : `drift: not a drift (${v.drift})`);
      else if (v.drift) void this.setFolof(driftFirst(v.drift), v.folofControl, v.drift).then((say) => this.event('set', say));
    }
    if ('look' in ch && this.seq && this.stage) {
      if (v.look && this.onAirIds.has(v.look)) { this.seq.go(v.look, 'virtual', this.stage.bus.features); said.push(`look ${v.look}`); }
      else if (v.look) said.push(`look ${v.look} is not on air: keeping the rotation`);
      else said.push('look: rotation');
    }
    const api = this.decks.filter((d) => !d.ending).at(-1)?.api as (VoicesApi & { mood?(id: string): { ok: boolean; say: string } }) | undefined;
    if ('genre' in ch && v.genre) { this.owner.apply({ kind: 'genre', id: v.genre }); said.push(`genre ${v.genre}`); }
    if ('mood' in ch && v.mood) { const r = api?.mood?.(v.mood); said.push(r ? r.say : `mood ${v.mood} from the next Generate`); }
    if ('capture' in ch) {
      if (v.capture) { void this.refreshDashCapture(); said.push(`capture ${v.capture}`); }
      else { this.dashCapture = null; said.push('capture off'); }
    }
    if (said.length) this.event('set', said.join(' · '));
  }
  /** A jam batch: the voice is made (in the mix before the limiter, at the kekek strip's level) on the first one. */
  private onJam(m: unknown) {
    if (!this.jam) {
      this.jam = new StreamJam(this.ctx, { capture: this.dest, speakers: this.monitor }, (msg) => this.event('warn', msg));
      if (this.sound) this.jam.level(this.sound);
    }
    this.jam.receive(m, this.jamMusic());
  }
  /** The station's key and bar grid now, from the fm engine that plays (Generate has neither: no snap, no quantize). */
  private jamMusic(): JamMusic {
    const fm = this.decks.filter((d) => !d.ending).at(-1)?.fm;
    if (!fm) return { key: null, grid: null };
    try { const st = fm.state(); return { key: st.playing ? st.key : null, grid: fm.grid() }; } catch { return { key: null, grid: null }; }
  }
  /** An owner command sent to this stream alone (the same parser as chat's, applied here, never shown as chat). */
  private applyOwner(text: string) {
    const r = parseOwner(text, this.looks.filter((l) => l.onAir).map((l) => ({ id: l.id, name: l.name })));
    if (!r) { this.event('owner', `${text.split(/\s/)[0]}: not an owner command`); return; }
    if (!r.ok) { this.event('owner', r.error); return; }
    const c = r.cmd;
    if (c.kind === 'card' && c.name) { c.big = c.big.replace('{name}', c.name.toUpperCase()).slice(0, 40); c.name = null; }
    this.owner.apply(c);
    this.event('owner', `applied ${text.slice(0, 60)}`);
  }
  /** The Streams page's thumbnail: a small JPEG of the output canvas over the ingest socket. */
  private thumbCanvas: HTMLCanvasElement | null = null;
  private async sendThumb() {
    if (!this.connected) return;
    this.thumbCanvas ??= Object.assign(document.createElement('canvas'), { width: 480, height: 270 });
    this.thumbCanvas.getContext('2d')!.drawImage(this.out, 0, 0, 480, 270);
    const blob = await new Promise<Blob | null>((r) => this.thumbCanvas!.toBlob(r, 'image/jpeg', 0.7));
    if (!blob) return;
    const b = new Uint8Array(await blob.arrayBuffer()); let bin = '';
    for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
    this.send({ type: 'thumb', jpeg: btoa(bin) });
  }
  private small: HTMLCanvasElement | null = null;
  private async sendFrame() {
    this.small ??= Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
    this.small.getContext('2d')!.drawImage(this.out, 0, 0, 640, 360);
    const blob = await new Promise<Blob | null>((r) => this.small!.toBlob(r, 'image/jpeg', 0.72));
    if (blob) await fetch('/api/broadcast/frame', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob }).catch(() => {});
  }

  dispose() {
    this.disposed = true; this.running = false; this.untap();
    cancelAnimationFrame(this.raf); this.timers.forEach(clearInterval); this.timers = [];
    this.stopRecorder(); try { this.ws?.close(); } catch { /* closed */ }
    for (const d of this.decks) d.dispose(); this.decks = [];
    const gl = this.stage?.gl; this.stage?.dispose(); try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* gone */ }
    this.holoHost.remove();
    this.folof?.dispose(); this.folof = null;
    this.murum?.dispose(); this.murum = null;
    this.jam?.dispose(); this.jam = null;
    this.eqMaster?.dispose(); this.eqMurum?.dispose(); this.fxMurum?.dispose(); this.eqMaster = this.eqMurum = null; this.fxMurum = null;
    try { this.outEl.pause(); this.outEl.srcObject = null; } catch { /* gone */ }
    // Generate's dispose may already have closed the shared context: close it once, quietly
    if (this.ctx.state !== 'closed') this.ctx.close().catch(() => { /* already closed */ });
    this.listeners.clear();
  }
}

const G = globalThis as unknown as { __ozoBroadcast?: BroadcastEngine | null };
export const engine = () => (G.__ozoBroadcast ??= new BroadcastEngine());
export const dropEngine = () => { G.__ozoBroadcast?.dispose(); G.__ozoBroadcast = null; };
