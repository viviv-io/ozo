// What capture remembers on this machine (localStorage), shared by every tool on the page through a tiny store:
//   allowed       the one global permission (Setup, or the first switch on any tool): off until the user turns it on
//   tools         per tool: its look-back buffer on or off (off by default even once allowed)
//   seconds       audio window; videoSeconds the video window (30, 60 or 120)
//   midi          keep the last few minutes of MIDI in memory while allowed (on once allowed)
//   whenHidden    'stop' (default): a hidden tab stops and clears every buffer; 'keep': keep listening
// Nothing here ever leaves the device. Read defensively: anything unknown falls back to the default.
export const CAPTURE_PREFS_KEY = 'ozo:capture:v2';
export const WINDOWS = [30, 60, 120] as const;
export type Window = (typeof WINDOWS)[number];

export interface CapturePrefs {
  allowed: boolean;
  tools: Record<string, boolean>;
  seconds: Window;
  videoSeconds: Window;
  midi: boolean;
  whenHidden: 'stop' | 'keep';
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const local = (): Store | null => (typeof localStorage === 'undefined' ? null : localStorage);

export const defaultCapturePrefs = (): CapturePrefs => ({ allowed: false, tools: {}, seconds: 60, videoSeconds: 30, midi: true, whenHidden: 'stop' });
const win = (v: unknown, d: Window): Window => ((WINDOWS as readonly number[]).includes(v as number) ? (v as Window) : d);
const TOOL = /^[a-z0-9][a-z0-9:+._-]{0,63}$/;

export function loadCapturePrefs(store: Store | null = local()): CapturePrefs {
  const d = defaultCapturePrefs();
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(store?.getItem(CAPTURE_PREFS_KEY) ?? '{}') ?? {}; } catch { /* broken entry: defaults */ }
  const tools: Record<string, boolean> = {};
  if (raw.tools && typeof raw.tools === 'object') for (const [k, v] of Object.entries(raw.tools as Record<string, unknown>)) if (TOOL.test(k) && v === true) tools[k] = true;
  return {
    allowed: raw.allowed === true,
    tools,
    seconds: win(raw.seconds, d.seconds),
    videoSeconds: win(raw.videoSeconds, d.videoSeconds),
    midi: raw.midi !== false,
    whenHidden: raw.whenHidden === 'keep' ? 'keep' : 'stop',
  };
}

export function saveCapturePrefs(p: CapturePrefs, store: Store | null = local()): void {
  try { store?.setItem(CAPTURE_PREFS_KEY, JSON.stringify(p)); } catch { /* storage blocked (a private window may refuse): not worth an error */ }
}

/** Is a tool's buffer listening? Only with the global permission and the tool's own switch. */
export const toolOn = (p: CapturePrefs, tool: string): boolean => p.allowed && p.tools[tool] === true;
/** Is MIDI being kept? Only with the global permission. */
export const midiOn = (p: CapturePrefs): boolean => p.allowed && p.midi;

// One store per page so every tool, the Setup card and the listening chip agree.
let current: CapturePrefs | null = null;
const subs = new Set<() => void>();
export function capturePrefs(): CapturePrefs { return (current ??= loadCapturePrefs()); }
export function setCapturePrefs(f: (p: CapturePrefs) => CapturePrefs): void {
  current = f(capturePrefs());
  saveCapturePrefs(current);
  for (const s of subs) s();
}
export function subscribeCapturePrefs(fn: () => void): () => void { subs.add(fn); return () => subs.delete(fn); }

// Which buffers are listening now, and how much memory they hold (for the chip and Setup).
const live = new Map<string, number>();
const liveSubs = new Set<() => void>();
let liveSnap: { tools: string[]; bytes: number } = { tools: [], bytes: 0 };
export function reportListening(tool: string, bytes: number | null): void {
  if (bytes === null) live.delete(tool); else live.set(tool, bytes);
  liveSnap = { tools: [...live.keys()], bytes: [...live.values()].reduce((a, b) => a + b, 0) };
  for (const s of liveSubs) s();
}
export const listening = () => liveSnap;
export function subscribeListening(fn: () => void): () => void { liveSubs.add(fn); return () => liveSubs.delete(fn); }
