// The mixer console at the foot of the Streams page (8 Dec 2026, the owner: "make a bottom dockable panel section where
// I can click on an instrument, like a context panel, and add and adjust all the effects on it from, similar to
// ableton", then "lets move eq into this so I can add effects and select instruments from one panel"): maia-ui's
// BottomPanel holding every engine's strip (fader, mute, meter, its EQ's curve, its effects) and a Master strip on the
// left, and on the right the selected one's chain in signal order, like Ableton's device view: its EQ (beleb) first,
// then its effects (sound.fx[engine], a kerek rack the stream page runs after the EQ) as devices, each with on or off,
// mix, a knob per setting (a choice as a list), move left or right, remove, and a + to add. Master shows the master
// EQ. Clicking a strip (its name, EQ or an effect chip) selects it. Pinned (the owner: "doesnt have to float, I
// should be able to collapse the whole pane but it should always be available and take the full width"): always
// there across the full width, folding to a strip and resizing, never floating or closed.
// Streams page (8 Dec 2026): the same mixer panes live in the page cockpit TileLayout with Live / Visuals (H/V split
// the whole cockpit). Pop-out cockpit (#/command/streams/cockpit) still uses the BottomPanel shell.
import { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { BottomPanel, bottomPanel, ContextMenu, Knob, PillButton, Select, Slider, TileLayout, Toggle, Tooltip, type ContextMenuSection, type Tile, type TilePane } from 'maia-ui';
import { jamRelay } from '../../../../modules/kekek/airTx';
import { JAM_VOLUME, jamLocalEnabled, jamLocalSubscribe, jamLocalVersion, jamSettings, jamStart, jamVolume } from '../../../../modules/kekek/jamSound';
import { HScroll } from './HScroll';
import { RoleSlots } from './RoleSlots';
import { EFFECTS, FAMILIES, effectByType } from '../../../../modules/fx/effects/index';
import { ENGINES, FX_MAX_SLOTS, FX_STRIPS, type EngineId, type StreamSound } from '../../../../modules/broadcast/sound';
import { EMPTY_STATE, type BelebState } from '../../../../modules/eq/design';
import type { SlotState } from '../../../../modules/fx/rack';
import type { ParamSpec } from '../../../../modules/synths/engine/types';
import { engineColor, engineStyle } from './engineColor';
import { AutomationPanel, LikedMixes, MixerStrips, NotConnected, SoundPanel, SoundsGood, VovovControls } from './SoundPanel';
import { MurumPanel } from './MurumPanel';
import { PopsBoard } from './PopsLauncher';
import { addEffectTo, isFxDrag, readFxDrag } from './PopsRail';
import type { LeadOption } from './useSound';
import type { SoundLike } from '../../../../modules/broadcast/sound';
import type { Meters, SoundPatch } from './useSound';

const EqEditor = lazy(() => import('./EqEditor'));
const FLAT: BelebState = { ...EMPTY_STATE, bands: [] };

/** Fixed zones — Strips / Effects (EQ) / Instruments (Roles). pickMode=free so picking Strips elsewhere
 *  cannot steal it and leave an empty EQ shell. Sound / FX stay available via Split or free pick. */
const MIXER_TILES: Tile = {
  kind: 'split', dir: 'column', ratio: 0.52,
  a: { kind: 'pane', id: 'strips' },
  b: {
    kind: 'split', dir: 'row', ratio: 0.48,
    a: { kind: 'pane', id: 'eq' },
    b: { kind: 'pane', id: 'roles' },
  },
};

export const devicePanel = bottomPanel('ozo.streams.devices.v1', { height: 520 });

type Focus = EngineId | 'master';
const FOCUS_KEY = 'ozo.streams.devices:engine';
const isFocus = (v: string | null): v is Focus => v === 'master' || ENGINES.some((e) => e.id === v);
const G = globalThis as unknown as { __ozoDeviceFocus?: { id: Focus; reveal: { id: string; n: number } | null; subs: Set<() => void> } };
const focus = (G.__ozoDeviceFocus ??= { reveal: null, id: ((): Focus => { try { const v = localStorage.getItem(FOCUS_KEY); return isFocus(v) ? v : 'master'; } catch { return 'master'; } })(), subs: new Set() });
const sub = (f: () => void) => { focus.subs.add(f); return () => { focus.subs.delete(f); }; };
/** Open the console and bring one of its panes into view (strips, eq, fx, sound, automation, murum, likes). */
export function showConsolePane(id: string) {
  focus.reveal = { id, n: (focus.reveal?.n ?? 0) + 1 };
  for (const f of focus.subs) f();
  if (devicePanel.get().mode === 'strip') devicePanel.set({ mode: 'docked' });
}
/** Select a strip (an engine, or 'master') in the mixer console and open it. */
export function openDevices(id: Focus) {
  focus.id = id; try { localStorage.setItem(FOCUS_KEY, id); } catch { /* private mode */ }
  for (const f of focus.subs) f();
  if (devicePanel.get().mode === 'strip') devicePanel.set({ mode: 'docked' });
}

/** A setting's knob: log settings turn along a log curve; a choice is a list. */
function ParamControl({ p, value, onChange }: { p: ParamSpec; value: number; onChange: (v: number) => void }) {
  if (p.options?.length) return <Select label={p.label} layout="stack" value={String(Math.round(value))} options={p.options.map((o, i) => ({ value: String(i), label: o }))} onChange={(v) => onChange(Number(v))} />;
  const log = p.curve === 'log' && p.min > 0;
  const unit = p.unit ? ` ${p.unit}` : '';
  const show = (v: number) => `${Math.abs(v) >= 100 ? Math.round(v) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2)}${unit}`;
  if (!log) return <Knob label={p.label} value={value} min={p.min} max={p.max} step={p.step || (p.max - p.min) / 200} defaultValue={p.default} display={show(value)} onChange={onChange} effects={false} />;
  const lo = Math.log10(p.min), hi = Math.log10(p.max);
  return <Knob label={p.label} value={Math.log10(Math.max(p.min, value))} min={lo} max={hi} step={(hi - lo) / 400} defaultValue={Math.log10(Math.max(p.min, p.default))} display={show(value)} onChange={(v) => onChange(10 ** v)} effects={false} />;
}

export interface ConsoleExtras {
  voices: LeadOption[]; connected: boolean | null;
  likes: { likes: SoundLike[] | null; like: (note: string) => Promise<SoundLike | null>; remove: (id: string) => Promise<unknown> };
  load: (l: SoundLike) => void;
}

/** Mixer tile map + rail tools for the Streams cockpit TileLayout (same panes as the BottomPanel shell).
 *  No pane Combobox in the top rail — EQ / Strips / Roles live as tiles; pick from each tile head (8 Dec 2026). */
export function useMixerPanes({ s, change, meters, extras }: { s: StreamSound; change: (p: SoundPatch) => void; meters: Meters | null; extras: ConsoleExtras }): {
  panes: Record<string, TilePane>;
  tools: ReactNode;
  menu: ReactNode;
  reveal: { id: string; n: number } | null;
  summary: string;
} {
  const sel = useSyncExternalStore(sub, () => focus.id, () => focus.id);
  const reveal = useSyncExternalStore(sub, () => focus.reveal, () => focus.reveal);
  const [adding, setAdding] = useState<{ x: number; y: number } | null>(null);
  const master = sel === 'master';
  const engine = master ? null : sel;
  const info = engine ? ENGINES.find((e) => e.id === engine) : null;
  const name = master ? 'Master' : info?.name ?? sel;
  const canFx = master || (!!engine && FX_STRIPS.includes(engine));
  const slots = master ? s.fx.master?.slots ?? [] : engine ? s.fx[engine]?.slots ?? [] : [];
  const eq = master ? s.eq.master : engine ? s.eq.strips[engine] ?? null : null;
  const put = (next: SlotState[]) => {
    const bus = master ? 'master' : engine;
    if (bus) change({ fx: { [bus]: next.length ? { version: 1, slots: next } : null } } as SoundPatch);
  };
  const edit = (id: string, f: (x: SlotState) => SlotState | null) => put(slots.flatMap((x) => { if (x.id !== id) return [x]; const y = f(x); return y ? [y] : []; }));
  const move = (id: string, step: number) => { const i = slots.findIndex((x) => x.id === id), j = i + step; if (i < 0 || j < 0 || j >= slots.length) return; const next = [...slots]; [next[i], next[j]] = [next[j]!, next[i]!]; put(next); };
  const add = (type: string) => { if (slots.length >= FX_MAX_SLOTS) return; const n = Math.max(0, ...slots.map((x) => Number(x.id.replace(/\D/g, '')) || 0)) + 1; put([...slots, { id: `s${n}`, type, on: true, mix: 1, params: {} }]); };
  const setEq = (st: BelebState | null) => (master ? change({ eq: { master: st ?? FLAT } }) : engine && change({ eq: { strips: { [engine]: st } } } as SoundPatch));
  const addSections: ContextMenuSection[] = FAMILIES.map((f) => ({ title: f.label, items: f.types.map((t) => effectByType(t)).filter((d): d is NonNullable<typeof d> => !!d).map((d) => ({ id: d.type, label: d.name, sub: d.line, run: () => add(d.type) })) }));
  const find = (q: string) => { const t = q.trim().toLowerCase(); return EFFECTS.filter((d) => !t || `${d.name} ${d.type} ${d.line}`.toLowerCase().includes(t)).map((d) => ({ id: d.type, label: d.name, sub: d.line, run: () => add(d.type) })); };
  const style = engine ? engineStyle(engine) : undefined;
  const summary = `${name}: EQ ${eq?.bands.length ? `${eq.bands.length} band${eq.bands.length === 1 ? '' : 's'}` : 'flat'}${slots.length ? ` → ${slots.map((x) => effectByType(x.type)?.name ?? x.type).join(' → ')}` : ''}`;
  const panes: Record<string, TilePane> = {
    strips: { title: 'Strips', render: () => (
      <div className="dv-strips-pane">
        <HScroll label="Mixer strips">
          <MixerStrips s={s} change={change} meters={meters} selected={sel} onSelect={(id) => openDevices(id)} />
          <Tooltip content="Master EQ and bus effects, before the limiter" side="top">
            <button
              type="button"
              className="dv-master"
              aria-pressed={master}
              onClick={() => openDevices('master')}
              data-fx-drop="master"
              onDragOver={(e) => { if (isFxDrag(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
              onDrop={(e) => {
                const type = readFxDrag(e.dataTransfer);
                if (!type) return;
                e.preventDefault();
                addEffectTo(s, change, 'master', type);
              }}
            >
              <b>Master</b>
              <span className="dim">EQ {s.eq.master.bands.length ? `${s.eq.master.bands.length} bands` : 'flat'}{s.fx.master?.slots.length ? ` · ${s.fx.master.slots.length} fx` : ''}</span>
            </button>
          </Tooltip>
        </HScroll>
        <StripSplit />
      </div>
    ) },
    roles: { title: 'Roles', render: () => <RoleSlots s={s} change={change} selected={sel} /> },
    eq: { title: 'EQ', tools: <span className="dv-on" style={style}>{name}</span>, render: () => (
      <div className="dv-chain" style={style}>
        <section className="dv-device dv-eq" data-on={eq?.bands.length ? '' : undefined} aria-label={`${name}'s EQ`}>
          <header className="dv-head">
            <b className="dv-name">EQ <span className="dim">beleb</span></b>
            {!master && eq ? (
              <Tooltip content="Remove the EQ" side="bottom">
                <button type="button" className="dv-icon" onClick={() => setEq(null)} aria-label={`Remove ${name}'s EQ`}>×</button>
              </Tooltip>
            ) : null}
          </header>
          <Suspense fallback={<p className="dim">Loading beleb…</p>}>
            <EqEditor title={`${name} EQ`} state={eq ?? FLAT} color={engine ? engineColor(engine) : undefined} height={200} onChange={(st) => setEq(st)} />
          </Suspense>
        </section>
      </div>
    ) },
    fx: { title: 'Effects', tools: <span className="dv-on" style={style}>{name}</span>, render: () => (
      <div className="dv-chain" style={style} aria-label={`${name}'s effects, after its EQ, in the order the sound goes through them`}>
        {engine === 'vovov' && <section className="dv-device dv-own" data-on="" aria-label="vovov's own controls"><header className="dv-head"><b className="dv-name">Vocals <span className="dim">vovov</span></b></header><VovovControls s={s} change={change} /></section>}
        {engine === 'murum' && <section className="dv-device dv-own" data-on="" aria-label="murum's own controls"><header className="dv-head"><b className="dv-name">Nature bed <span className="dim">murum</span></b></header><MurumPanel s={s} change={change} connected={extras.connected} /></section>}
        {slots.map((x, i) => {
          const d = effectByType(x.type);
          return (
            <section key={x.id} className="dv-device" data-on={x.on || undefined} aria-label={d?.name ?? x.type}>
              <header className="dv-head">
                <Toggle label={d?.name ?? x.type} checked={x.on} onChange={(on) => edit(x.id, (y) => ({ ...y, on }))} />
                <span className="dv-tools">
                  <Tooltip content="Earlier in the chain" side="bottom">
                    <button type="button" className="dv-icon" disabled={i === 0} onClick={() => move(x.id, -1)} aria-label={`Move ${d?.name ?? x.type} earlier`}>←</button>
                  </Tooltip>
                  <Tooltip content="Later in the chain" side="bottom">
                    <button type="button" className="dv-icon" disabled={i === slots.length - 1} onClick={() => move(x.id, 1)} aria-label={`Move ${d?.name ?? x.type} later`}>→</button>
                  </Tooltip>
                  <Tooltip content="Remove this effect" side="bottom">
                    <button type="button" className="dv-icon" onClick={() => edit(x.id, () => null)} aria-label={`Remove ${d?.name ?? x.type}`}>×</button>
                  </Tooltip>
                </span>
              </header>
              <div className="dv-params">
                <Knob label="Mix" value={x.mix} min={0} max={1} step={0.01} defaultValue={1} display={`${Math.round(x.mix * 100)}%`} onChange={(mix) => edit(x.id, (y) => ({ ...y, mix }))} effects={false} />
                {(d?.params ?? []).map((p) => (
                  <ParamControl key={p.id} p={p} value={x.params[p.id] ?? p.default}
                    onChange={(v) => edit(x.id, (y) => ({ ...y, params: { ...y.params, [p.id]: Math.min(p.max, Math.max(p.min, v)) } }))} />
                ))}
              </div>
            </section>
          );
        })}
        {canFx && slots.length < FX_MAX_SLOTS && (
          <button type="button" className="dv-add" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAdding({ x: r.left, y: r.top }); }} aria-label={`Add an effect to ${name}`}>
            <span aria-hidden="true">+</span><span>Add effect</span>
          </button>
        )}
        {!master && !canFx && <p className="dim dv-empty">{name} shares a bus with other engines on the stream, so it takes an EQ but no effects of its own yet.</p>}
      </div>
    ) },
    sound: { title: 'Sound', render: () => <><NotConnected connected={extras.connected} /><SoundPanel s={s} change={change} voices={extras.voices} connected={extras.connected} /></> },
    automation: { title: 'Automation', render: () => <AutomationPanel s={s} change={change} connected={extras.connected} /> },
    murum: { title: 'Murum', render: () => <MurumPanel s={s} change={change} connected={extras.connected} /> },
    pops: { title: 'Pops', render: () => <PopsBoard s={s} change={change} /> },
    likes: { title: 'Liked mixes', render: () => <LikedMixes likes={extras.likes.likes} onLoad={extras.load} onDelete={(id) => void extras.likes.remove(id)} /> },
  };
  const tools = (
    <span className="dv-rail-tools">
      <StripSize />
      <HearHere />
      <KeysOnStream />
      <SoundsGood onLike={extras.likes.like} compact />
    </span>
  );
  const menu = adding ? <ContextMenu at={adding} title={`Add to ${name}`} sections={addSections} find={find} findPlaceholder="Find an effect" onClose={() => setAdding(null)} /> : null;
  return { panes, tools, menu, reveal, summary };
}

export function DeviceView({ s, change, meters, extras }: { s: StreamSound; change: (p: SoundPatch) => void; meters: Meters | null; extras: ConsoleExtras }) {
  const m = useMixerPanes({ s, change, meters, extras });
  const sel = useSyncExternalStore(sub, () => focus.id, () => focus.id);
  const master = sel === 'master';
  const engine = master ? null : sel;
  const style = engine ? engineStyle(engine) : undefined;
  const name = master ? 'Master' : ENGINES.find((e) => e.id === engine)?.name ?? sel;
  return (
    <BottomPanel
      store={devicePanel}
      pinned
      left="0px"
      label="Mixer"
      title={<span className="dv-title" style={style}>Mixer <span className="dim">· {name}</span></span>}
      tools={m.tools}
      strip={<span className="dim dv-strip-line">{m.summary}</span>}
    >
      <TileLayout label="Mixer panes" storageKey="ozo.streams.mixer.tiles:v6" initial={MIXER_TILES} stackBelow={720} reveal={m.reveal} pickMode="free" panes={m.panes} />
      {m.menu}
    </BottomPanel>
  );
}

/** One handle for every strip (8 Dec 2026): drag it down and the faders all drop, so the effects have more room. */
const INSERTS_KEY = 'ozo.streams.mixer:inserts';
const INSERTS_MIN = 48;
const INSERTS_MAX = 340;
const readInserts = (): number | null => {
  try {
    const n = Number(localStorage.getItem(INSERTS_KEY));
    return Number.isFinite(n) ? Math.min(INSERTS_MAX, Math.max(INSERTS_MIN, n)) : null;
  } catch { return null; }
};
function StripSplit() {
  const ref = useRef<HTMLDivElement>(null);
  const [h, setH] = useState<number | null>(readInserts);
  const pane = () => ref.current?.closest('.dv-strips-pane') as HTMLElement | null;
  useEffect(() => {
    const el = pane();
    if (!el) return;
    if (h == null) el.style.removeProperty('--ck-inserts-h');
    else el.style.setProperty('--ck-inserts-h', `${h}px`);
    const place = () => {
      const handle = ref.current;
      const host = handle?.closest('.dv-strips-pane') as HTMLElement | null;
      const mixer = host?.querySelector('.ck-mixer');
      const slot = mixer?.querySelector('.channel-strip-slot[data-slot="inserts"]');
      const row = host?.querySelector('.hscroll-row');
      if (!handle || !host || !mixer || !slot) return;
      const hostBox = host.getBoundingClientRect();
      const mix = mixer.getBoundingClientRect();
      const view = row?.getBoundingClientRect();
      const left = Math.max(mix.left, view?.left ?? mix.left);
      const right = Math.min(mix.right, view?.right ?? mix.right);
      const mid = left < right ? (left + right) / 2 : mix.left + mix.width / 2;
      handle.style.top = `${slot.getBoundingClientRect().bottom - hostBox.top - 7}px`;
      handle.style.left = `${mid - hostBox.left}px`;
    };
    place();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    ro?.observe(el);
    const row = el.querySelector('.hscroll-row');
    row?.addEventListener('scroll', place, { passive: true });
    return () => { ro?.disconnect(); row?.removeEventListener('scroll', place); };
  }, [h]);
  const onDown = (e: ReactPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const el = pane();
    const cur = h ?? (el ? parseFloat(getComputedStyle(el).getPropertyValue('--ck-inserts-h')) : 96);
    const start = { y: e.clientY, h: Number.isFinite(cur) ? cur : 96 };
    e.currentTarget.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const next = Math.round(Math.min(INSERTS_MAX, Math.max(INSERTS_MIN, start.h + ev.clientY - start.y)));
      setH(next);
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      setH((v) => { try { if (v != null) localStorage.setItem(INSERTS_KEY, String(v)); } catch { /* private mode */ } return v; });
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
  };
  return (
    <div
      ref={ref}
      className="ck-split"
      role="separator"
      aria-orientation="horizontal"
      aria-valuemin={INSERTS_MIN}
      aria-valuemax={INSERTS_MAX}
      aria-valuenow={h ?? undefined}
      aria-label="Drag down to give the effects more room"
      title="Drag down to give the effects more room"
      onPointerDown={onDown}
    >
      <span />
    </div>
  );
}

/** How big the strips are (8 Dec 2026, the owner: "let me adjust sizes of some of these controls"): S, M or L, saved
 *  on this machine; it sets the strip width and the fader's height for the whole console. */
const SIZE_KEY = 'ozo.streams.mixer:size';
type StripSizeId = 's' | 'm' | 'l';
const applySize = (v: StripSizeId) => { if (typeof document !== 'undefined') document.documentElement.dataset.mixerSize = v; };
const readSize = (): StripSizeId => { try { const v = localStorage.getItem(SIZE_KEY); return v === 's' || v === 'l' ? v : 'm'; } catch { return 'm'; } };
applySize(readSize());
const SIZE_TIP: Record<StripSizeId, string> = {
  s: 'Small strips — narrower faders, more engines visible',
  m: 'Medium strips — default mixer strip size',
  l: 'Large strips — taller faders, easier to grab',
};
function StripSize() {
  const [v, setV] = useState<StripSizeId>(readSize);
  const pick = (n: StripSizeId) => { setV(n); applySize(n); try { localStorage.setItem(SIZE_KEY, n); } catch { /* private mode */ } };
  return (
    <span className="dv-size" role="radiogroup" aria-label="Strip size">
      {(['s', 'm', 'l'] as const).map((n) => (
        <Tooltip key={n} content={SIZE_TIP[n]} side="top">
          <button type="button" role="radio" aria-checked={v === n} aria-label={SIZE_TIP[n]} className="dv-size-btn" onClick={() => pick(n)}>{n.toUpperCase()}</button>
        </Tooltip>
      ))}
    </span>
  );
}

/** Zero-delay local jam monitor (same path as kekek “Hear myself here”): interactive latency, not the late stream loopback. */
function HearHere() {
  useSyncExternalStore(jamRelay.subscribe, jamRelay.version, jamRelay.version);
  const air = jamRelay.get();
  useSyncExternalStore(air?.subscribe ?? (() => () => {}), air?.version ?? (() => 0), () => 0);
  useSyncExternalStore(jamLocalSubscribe, jamLocalVersion, jamLocalVersion);
  // jamSound.localOn is the audible mute (shared store); hear stays mirrored for stream speaker tap.
  const on = jamSettings().localOn;
  const [vol, setVol] = useState(() => jamSettings().volume);
  const tip = on
    ? 'Local monitor on — jam / keys at interactive latency (not the delayed stream)'
    : 'Local monitor off — turn on for zero-delay kekek; off = listen through the stream’s Hear it here (late)';
  return (
    <span className="dv-hear">
      <Tooltip content={tip} side="top">
        <PillButton
          size="sm"
          pressed={on}
          aria-pressed={on}
          aria-label="Hear Here"
          title={tip}
          onClick={() => {
            const next = !on;
            // Always drive jamSound.localOn from this pill (don't rely only on syncLocalVoice / HMR).
            if (air) air.setOpts({ hear: next ? 'local' : 'stream' });
            jamLocalEnabled(next);
            if (next) void jamStart();
          }}
        >
          Hear Here
        </PillButton>
      </Tooltip>
      <Slider
        label="Hear Here volume"
        hideLabel
        value={vol}
        min={0}
        max={1}
        step={0.01}
        defaultValue={JAM_VOLUME}
        display={`${Math.round(vol * 100)}%`}
        effects={false}
        onChange={(v) => { setVol(v); jamVolume(v); }}
      />
    </span>
  );
}

/** Control spotlight on the stream picture (same switch as Jam / kekek): keys, scale and chord while you jam. */
function KeysOnStream() {
  useSyncExternalStore(jamRelay.subscribe, jamRelay.version, jamRelay.version);
  const air = jamRelay.get();
  useSyncExternalStore(air?.subscribe ?? (() => () => {}), air?.version ?? (() => 0), () => 0);
  const on = !!air?.show;
  const tip = !air
    ? 'Open the Streams cockpit (Jam attaches) to put the keys overlay on the stream'
    : on
      ? 'Keys overlay on — Control spotlight on the stream while you jam (gone ~3 s after the last note)'
      : 'Keys overlay off — turn on to show the keys, scale and chord on the stream picture';
  return (
    <Tooltip content={tip} side="top">
      <PillButton
        size="sm"
        pressed={on}
        disabled={!air}
        aria-pressed={on}
        aria-label="Keys on stream"
        title={tip}
        onClick={() => { if (air) air.setShow(!on); }}
      >
        Keys on stream
      </PillButton>
    </Tooltip>
  );
}

export function DeviceToggle() {
  const folded = useSyncExternalStore(devicePanel.subscribe, () => devicePanel.get().mode === 'strip', () => false);
  return (
    <Tooltip content="Mixer at the foot of the page: every strip, its EQ and effects">
      <PillButton pressed={!folded} onClick={() => devicePanel.set({ mode: folded ? 'docked' : 'strip' })}>{folded ? 'Show mixer' : 'Fold mixer'}</PillButton>
    </Tooltip>
  );
}
