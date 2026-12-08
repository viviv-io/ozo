// ozo fm's player (7 Dec 2026), built from the owner's design-pass picks:
//   fm-layout A  "Player bar + drawers": one player bar over Holo and ONE drawer (Listen · Stations · Keep · Settings),
//                replacing the side rail that stacked everything in one scroll.
//   fm-controls  C "Two tiers" (default): play, now playing, station and Keep on top; Sound unfolds the Steer pad,
//                atmosphere and volume. B "Play, keep, Steer" (option): Steer opens one card above the bar.
//   fm-kekek-dock C "Floating with snap" (default): kekek floats in a free corner and snaps to corners only, clear of
//                the bar and the drawer. A "Under the controls" (option): kekek opens straight under the bar.
//   fm-library   C grid with A's darker panels: stations, kept moments and playlists as tiles on the drawer's dark glass.
//   fm-station-glyphs A "Line" (glyphs.ts' default).
// Every control is maia-ui; this file only lays them out. The Steer pad (maia-ui XYPad) the owner loves is used more:
// the genre Steer pad in the bar and the full genre matrix in Listen on the free wander, and a Tone pad (filter meld
// across, volume up) everywhere, stations too, where the shared clock steers the genre.
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { DockDeck, DockWindow, ExpandIcon, FlaskIcon, IconButton, Menu, OnAirDot, PillButton, PlayButton, Segmented, Select, Slider, Tabs, TabPanel, VolumePopover, XYPad, CloseIcon, dockDeck, type MenuEntry } from 'maia-ui';
import { KEKEK_ID } from '../kekek/pop';
import { CORNERS, DRAWER_TABS, nearestCorner, type ControlsStyle, type DrawerTab } from './layout';
import { STATIONS } from './stations';
import { stationHref } from './StationList';
import { RING } from './meld';
import { ATMOS_LABELS, type AtmosLevel } from './colour';

const KekekBody = lazy(() => import('../kekek/Kekek').then((m) => ({ default: m.Body })));

/** kekek's own deck on the fm page (a fresh key: the old bottom dock's saved layout doesn't carry over). */
export const FM_KEKEK_DECK = 'ozo.fm.dock.v2';

// ------------------------------------------------------------------ the Steer pads
/** The genre Steer pad: the puck on fm's genre map (slow to fast across, dark to bright up). */
export function SteerPad({ x, y, genre, onSteer }: { x: number; y: number; genre: string; onSteer: (x: number, y: number) => void }) {
  return <XYPad label="Steer" x={x} y={y} display={genre} xAxis={['slow', 'fast']} yAxis={['dark', 'bright']} onChange={onSteer} />;
}
/** The Tone pad: the filter meld across, volume up. Works on stations too (the clock steers the genre, not the tone). */
export function TonePad({ meld, meldName, volume, onTone }: { meld: number; meldName: string; volume: number; onTone: (meld: number, volume: number) => void }) {
  return (
    <XYPad label="Tone" x={meld / RING} y={volume} display={`${meldName} · ${Math.round(volume * 100)}%`} xAxis={['filter', 'meld']} yAxis={['quiet', 'loud']}
      onChange={(x, y) => onTone(Math.min(RING - 0.001, Math.max(0, x * RING)), y)} />
  );
}
export function AtmosControl({ value, onChange, showLabel = false }: { value: AtmosLevel; onChange: (l: AtmosLevel) => void; showLabel?: boolean }) {
  return <Segmented<string> label="Atmosphere" showLabel={showLabel} wide value={String(value)} options={ATMOS_LABELS.map((l, i) => ({ value: String(i), label: l }))} onChange={(v) => onChange(Number(v) as AtmosLevel)} />;
}
export function VolumeControl({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return <Slider label="Volume" value={value} min={0} max={1} step={0.01} defaultValue={0.8} display={`${Math.round(value * 100)}%`} onChange={onChange} />;
}

/** Tune in: the seventeen stations and the free wander, one pick (a station is its own page). */
export function StationSelect({ current }: { current?: string }) {
  const value = current ?? 'wander';
  return (
    <Select<string> label="Station" layout="bare" wide value={value}
      options={[{ value: 'wander', label: 'Free wander' }, ...STATIONS.map((s) => ({ value: s.id, label: s.title }))]}
      onChange={(v) => { if (v === value) return; const s = STATIONS.find((x) => x.id === v); location.assign(s ? stationHref(s) : '/wander'); }} />
  );
}

// ------------------------------------------------------------------ the player bar
export interface BarProps {
  style: ControlsStyle;
  playing: boolean;
  busy: boolean;
  onPlay: () => void;
  onKeep: () => void;
  /** Station or "Free wander", then the genre, key and tempo. */
  station: string;
  stationId?: string;
  onAir: 'synced' | 'live' | 'off';
  what: string;
  /** The unfolding tier (C) or the Steer card (B). */
  sound: ReactNode;
  /** The Sound tier (C) or Steer card (B) open. */
  more: boolean;
  onMore: (open: boolean) => void;
  keys: { show: boolean; open: boolean; toggle: () => void };
  drawer: { open: boolean; toggle: () => void };
  /** The Instruments side panel (leadPick tuning): a visible button beside the controls. */
  instruments?: { open: boolean; toggle: () => void };
  /** Volume, one hover or tap away on the bar's top row (also in the Sound tier and in Listen). */
  volume: number;
  onVolume: (v: number) => void;
  /** Clean view: hide the bar and everything else; a small play/volume pill stays (key H). */
  onHide: () => void;
}

export function PlayerBar(p: BarProps) {
  const { more, onMore: setMore } = p; // C: the Sound tier; B: the Steer card
  const now = (
    <div className="pb-now" aria-live="off">
      <span className="pb-now-station"><OnAirDot state={p.playing ? p.onAir : 'off'} />{p.station}</span>
      <span className="pb-now-what">{p.what}</span>
    </div>
  );
  const keep = <PillButton className="pb-keep fm-44" onClick={p.onKeep} disabled={!p.playing} aria-keyshortcuts="K" aria-label="Keep this moment">♥ <span className="pb-word">Keep this</span><span className="pb-short">Keep</span></PillButton>;
  const keys = p.keys.show ? <PillButton className="pb-keys fm-44" pressed={p.keys.open} aria-expanded={p.keys.open} onClick={p.keys.toggle} aria-label="Jam keys (kekek)" title="kekek, the jam keys: the scale ozo fm is playing now, and the chord you hold">Keys</PillButton> : null;
  const drawer = <PillButton className="pb-more fm-44" pressed={p.drawer.open} aria-expanded={p.drawer.open} aria-controls="fm-drawer" onClick={p.drawer.toggle} aria-label="More: listen, stations, keep, settings"><span className="pb-word">More</span><span className="pb-short" aria-hidden>⋯</span></PillButton>;
  const instr = p.instruments ? <PillButton className="pb-instr fm-44" pressed={p.instruments.open} aria-expanded={p.instruments.open} aria-keyshortcuts="I" onClick={p.instruments.toggle} aria-label="Instruments: tune the lead voice, the mix and your notes while it plays" title="Instruments: tune this station while it plays (I)"><FlaskIcon size={16} /> <span className="pb-word">Instruments</span></PillButton> : null;
  const play = <span className="pb-play"><PlayButton playing={p.playing} onClick={p.onPlay} label={p.busy ? { play: 'Starting', stop: 'Pause' } : undefined} /></span>;
  const vol = <span className="pb-vol"><VolumePopover value={p.volume} onChange={p.onVolume} /></span>;
  const hide = <IconButton className="pb-hide fm-44" aria-label="Hide the controls (H): the visuals full screen, a small pause and volume stay" title="Hide the controls (H)" aria-keyshortcuts="H" onClick={p.onHide}><ExpandIcon size={16} /></IconButton>;
  if (p.style === 'B') {
    return (
      <div className="pb-unit pb-b">
        {more && <section className="fm-glass pb-card" aria-label="Steer">{p.sound}</section>}
        <section className="fm-glass pb-bar" aria-label="Player">
          {play}{now}{vol}{keep}
          <PillButton className="pb-sound fm-44" pressed={more} aria-expanded={more} onClick={() => setMore(!more)} aria-label="Steer: station, genre, atmosphere, volume">Steer</PillButton>
          {instr}{keys}{drawer}{hide}
        </section>
      </div>
    );
  }
  return (
    <section className="fm-glass pb-bar pb-c" aria-label="Player" data-open={more || undefined}>
      <div className="pb-top">
        {play}{now}{vol}
        <span className="pb-station"><StationSelect current={p.stationId} /></span>
        {keep}
        <PillButton className="pb-sound fm-44" pressed={more} aria-expanded={more} onClick={() => setMore(!more)} aria-label="Sound: Steer pad, atmosphere, volume">{more ? 'Less' : 'Sound'}</PillButton>
        {instr}{keys}{drawer}{hide}
      </div>
      {more && <div className="pb-tier">{p.sound}</div>}
    </section>
  );
}

// ------------------------------------------------------------------ the drawer
export function Drawer({ tab, onTab, onClose, children }: { tab: DrawerTab; onTab: (t: DrawerTab) => void; onClose: () => void; children: ReactNode }) {
  return (
    <section id="fm-drawer" className="fm-glass fm-drawer" aria-label="ozo fm drawer" data-tab={tab}>
      <header className="fm-drawer-head">
        <Tabs<DrawerTab> id="fm-drawer-tabs" label="ozo fm" value={tab} wide onChange={onTab} tabs={DRAWER_TABS} />
        <IconButton className="fm-44" aria-label="Close the drawer" onClick={onClose}><CloseIcon size={16} /></IconButton>
      </header>
      <div className="fm-drawer-body"><TabPanel id="fm-drawer-tabs" value={tab}>{children}</TabPanel></div>
    </section>
  );
}

/** One tile in the Keep grid: a name, a line, one main action and a ⋯ menu for the rest (maia-ui Menu). */
export function KeepTile({ name, line, main, more }: { name: string; line: string; main: ReactNode; more: MenuEntry[] }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLSpanElement>(null);
  return (
    <li className="fm-tile">
      <span className="fm-tile-name">{name}<small>{line}</small></span>
      <span className="fm-tile-acts">
        {main}
        {more.length > 0 && (
          <span className="fm-tile-more" ref={btn}>
            <PillButton size="sm" className="fm-44" aria-haspopup="menu" aria-expanded={open} aria-label={`More for: ${name}`} onClick={() => setOpen(!open)}>⋯</PillButton>
            {open && <Menu label={`More for ${name}`} items={more.map((m) => ('onSelect' in m ? { ...m, onSelect: () => { setOpen(false); m.onSelect(); } } : m))} onClose={() => setOpen(false)} align="end" anchor={btn} />}
          </span>
        )}
      </span>
    </li>
  );
}

// ------------------------------------------------------------------ kekek
/** C: kekek floating in a corner. Corners only: a drop anywhere else snaps to the nearest corner. fm.css keeps every
 *  corner clear of the bar and the drawer (with the sizes main.tsx measures). */
export function KekekFloat() {
  const d = dockDeck(FM_KEKEK_DECK);
  useEffect(() => d.subscribe(() => {
    const it = d.item(KEKEK_ID);
    if (it.side !== 'floating') return;
    const r = document.querySelector('.fm-kekek-pop')?.getBoundingClientRect();
    const at = it.at ?? { x: 0, y: 0 };
    d.set(KEKEK_ID, { side: nearestCorner(at.x, at.y, r?.width ?? 460, r?.height ?? 260, innerWidth, innerHeight) });
  }), [d]);
  return (
    <DockDeck page="/fm" storageKey={FM_KEKEK_DECK} keys={null} idleMs={0} peekLabel="Jam keys">
      <DockWindow id={KEKEK_ID} title="kekek · jam keys" defaultSide="top-right" defaultState="open" sides={CORNERS} className="pop pop-kekek fm-kekek-pop">
        <Suspense fallback={<p className="pop-dim">Loading…</p>}><KekekBody /></Suspense>
      </DockWindow>
    </DockDeck>
  );
}
/** Whether the floating kekek is open (and its toggle). */
export function useKekekFloat(): { open: boolean; toggle: () => void; close: () => void } {
  const d = dockDeck(FM_KEKEK_DECK);
  const s = useSyncExternalStore(d.subscribe, d.get, d.get);
  const open = d.item(KEKEK_ID, { side: 'top-right', state: 'open' }).open && !s.hidden;
  return { open, toggle: () => d.toggle(KEKEK_ID), close: () => d.close(KEKEK_ID) };
}
/** A: kekek straight under the controls, one unit with the bar. */
export function KekekUnder() {
  return (
    <section className="fm-glass fm-kekek-under" aria-label="kekek, jam keys">
      <header className="fm-sec-head"><b>kekek</b><span>jam keys</span></header>
      <Suspense fallback={<p className="pop-dim">Loading…</p>}><KekekBody /></Suspense>
    </section>
  );
}
