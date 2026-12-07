// senes across windows: the window that plays (the host) publishes its song and transport over the link (sync.ts);
// a second window (a guest) shows a DawMirror that follows it and sends every press back as a command. If the playing
// window closes, a guest takes the song over and keeps it going. One link per window, on globalThis.
import { openLink, type Link, type LinkOptions, type LinkRole } from './sync';
import type { DawSong } from './song';
import type { DawEdit, DawHandover, DawModel, DawSelection, TransportView } from './transport';

/** What the host publishes: everything needed to carry on, the transport's view, and when it was read. */
export interface DawState extends DawHandover { view: TransportView; bpm: number; wall: number }

/** The commands a guest can send: the DawModel's methods, by name. */
export const DAW_COMMANDS = [
  'play', 'stop', 'seek', 'setTempo', 'setRecording', 'launch', 'launchScene', 'stopTrack', 'stopAll', 'backToArrangement',
  'setMute', 'setSolo', 'setArm', 'setVolume', 'setQuant', 'setLoopOn', 'setSelection', 'edit', 'setPreset',
] as const;
export type DawCommandName = (typeof DAW_COMMANDS)[number];
export interface DawCommand { name: DawCommandName; args: unknown[] }

export function stateOf(model: DawModel & { handover(): DawHandover }, wall = Date.now()): DawState {
  return { ...model.handover(), view: model.view(), bpm: model.song.bpm, wall };
}

/** Run a guest's command on the host's model (only the listed names). */
export function runCommand(model: DawModel, cmd: DawCommand): void {
  if (!DAW_COMMANDS.includes(cmd.name)) return;
  (model[cmd.name] as (...a: unknown[]) => void).apply(model, cmd.args);
}

const mod = (a: number, m: number) => ((a % m) + m) % m;

/** A guest's copy of the host's song: reads come from the last snapshot (the beat moved on by the wall clock),
 *  every change goes to the host as a command. */
export class DawMirror implements DawModel {
  private s: DawState | null = null;
  private fns = new Set<() => void>();
  constructor(private send: (cmd: DawCommand) => void, private now: () => number = Date.now) {}

  apply(state: DawState): void { this.s = state; for (const f of this.fns) f(); }
  get ready(): boolean { return !!this.s; }
  private st(): DawState {
    if (!this.s) throw new Error('senes: no state from the host yet');
    return this.s;
  }
  get song(): DawSong { return this.st().song; }
  get running() { return this.s?.running ?? false; }
  get recording() { return this.s?.recording ?? false; }
  get quant() { return this.s?.quant ?? 4; }
  get loopOn() { return this.s?.loopOn ?? true; }
  get muted() { return this.s?.muted ?? []; }
  get soloed() { return this.s?.soloed ?? []; }
  get armed() { return this.s?.armed ?? []; }
  get volume() { return this.s?.volume ?? []; }
  get selection(): DawSelection { return this.s?.selection ?? { cell: null, clip: null }; }

  /** The host's view, moved on to now. */
  view(): TransportView {
    const s = this.st();
    const v = s.view;
    if (!s.running) return v;
    const beats = (Math.max(0, this.now() - s.wall) / 1000) * (s.bpm / 60);
    let pos = v.pos + beats;
    const l = s.song.loop;
    if (s.loopOn && !s.recording && l && l.end - l.start >= 1 && v.pos < l.end && pos >= l.end) pos = l.start + mod(pos - l.start, l.end - l.start);
    return {
      ...v, beat: v.beat + beats, pos,
      tracks: v.tracks.map((t, i) => {
        if (!t.playing) return t;
        const id = s.song.slots[i]?.[t.playing.scene];
        const len = (id && s.song.clips[id]?.length) || 1;
        return { ...t, playing: { ...t.playing, progress: mod(t.playing.progress + beats / len, 1) } };
      }),
    };
  }
  subscribe(fn: () => void) { this.fns.add(fn); return () => { this.fns.delete(fn); }; }
  update(): void {}
  private c = (name: DawCommandName) => (...args: unknown[]) => this.send({ name, args });
  play = this.c('play'); stop = this.c('stop'); seek = this.c('seek'); setTempo = this.c('setTempo'); setRecording = this.c('setRecording');
  launch = this.c('launch'); launchScene = this.c('launchScene'); stopTrack = this.c('stopTrack'); stopAll = this.c('stopAll');
  backToArrangement = this.c('backToArrangement'); setMute = this.c('setMute'); setSolo = this.c('setSolo'); setArm = this.c('setArm');
  setVolume = this.c('setVolume'); setQuant = this.c('setQuant'); setLoopOn = this.c('setLoopOn'); setPreset = this.c('setPreset');
  setSelection = (patch: Partial<DawSelection>) => {
    // selection shows at once here, then the host's snapshot confirms it
    if (this.s) this.s = { ...this.s, selection: { ...this.s.selection, ...patch } };
    this.send({ name: 'setSelection', args: [patch] });
    for (const f of this.fns) f();
  };
  edit = (patch: DawEdit) => {
    if (this.s) {
      const song = this.s.song;
      this.s = { ...this.s, song: { ...song, ...(patch.arrangement ? { arrangement: patch.arrangement } : {}), ...(patch.loop !== undefined ? { loop: patch.loop } : {}),
        ...(patch.clips ? { clips: { ...song.clips, ...patch.clips } } : {}), ...(patch.slots ? { slots: patch.slots } : {}) } };
    }
    this.send({ name: 'edit', args: [patch] });
    for (const f of this.fns) f();
  };
}

export interface DawLinkHost {
  /** The playing transport in this window. */
  transport: DawModel & { handover(): DawHandover; takeOver(h: DawHandover): void };
  /** Get audio ready (engines loaded) before taking a song over. */
  start?: () => Promise<void>;
}

export interface DawLink {
  readonly link: Link<DawCommand>;
  readonly mirror: DawMirror;
  readonly role: LinkRole;
  /** The model a page should show: the transport when this window plays, the mirror when it follows. */
  model(): DawModel;
  onRole(fn: (r: LinkRole) => void): () => void;
  close(): void;
}

export const DAW_CHANNEL = 'ozo.daw.link';

/** Join the link for one window. `opts` lets tests pass a port, an id and timers. */
export function createDawLink(host: DawLinkHost, opts: Partial<LinkOptions<DawState, DawCommand>> = {}): DawLink {
  let link!: Link<DawCommand>;
  const mirror = new DawMirror((cmd) => link.command(cmd));
  link = openLink<DawState, DawCommand>({
    name: DAW_CHANNEL,
    snapshot: () => stateOf(host.transport),
    apply: (s) => mirror.apply(s),
    run: (cmd) => runCommand(host.transport, cmd),
    promoted: (s) => {
      if (!s) return;
      const go = () => host.transport.takeOver(s);
      if (host.start) host.start().then(go, go); else go();
    },
    ...opts,
  });
  // The host publishes every change, and five times a second while playing (guests move the playhead in between).
  let queued = false;
  const publish = () => { if (queued || link.role !== 'host') return; queued = true; queueMicrotask(() => { queued = false; link.publish(); }); };
  const off = host.transport.subscribe(publish);
  const tick = setInterval(() => { if (host.transport.running) publish(); }, 200);
  return {
    link, mirror,
    get role() { return link.role; },
    model: () => (link.role === 'guest' ? mirror : host.transport),
    onRole: (fn) => link.onRole(fn),
    close: () => { off(); clearInterval(tick); link.close(); },
  };
}

const G = globalThis as unknown as { __ozoDawLink?: DawLink };
/** This window's link (null until the page has opened it). For other modules (Push 2) to ask who plays. */
export const dawLink = (): DawLink | null => G.__ozoDawLink ?? null;
export function openDawLink(host: DawLinkHost): DawLink {
  return (G.__ozoDawLink ??= createDawLink(host));
}
export function closeDawLink(): void { G.__ozoDawLink?.close(); G.__ozoDawLink = undefined; }
