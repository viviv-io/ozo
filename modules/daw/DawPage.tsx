// senes (code name daw): ozo's focused clip-launch view (#/daw). One song, two views: Session (a clip grid, tracks
// across and scenes down, launches on the next bar) and Arrangement (the same tracks on a timeline with a loop brace,
// a playhead and zoom), one at a time or split side by side or stacked, with a detail area (the selected track's
// device and clip) under them. Record writes Session launches into the Arrangement. A second window shows the other
// view, kept in step over the link (link.ts, sync.ts). Full screen over the shell; Escape leaves.
// Every control is maia-ui's. Sound: each track plays an Instruments engine (modules/daw/audio.ts), in one window only.
import { createPortal } from 'react-dom';
import { useEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ClipLanes, Dialog, PianoRoll, PillButton, PlayButton, Segmented, Select, SessionGrid, Slider, SplitPane, NumberField, TextField, TrackHeader, rulerMarks,
  chordParts, useReducedMotion, type Clip, type SessionCell,
} from 'maia-ui';
import { instrumentById } from '../instruments/registry';
import { ozoDock } from '../dock/ozo';
import { pops, openPop } from '../pops/registry';
import { navigate } from '../../src/router';
import { dawRig } from './audio';
import { BAR, demoSong, songLength } from './song';
import { DAW_LOOKS, type DawLook, lookOf, saveLook } from './looks';
import { DEFAULT_LAYOUT, LAYOUT_KEY, layoutReducer, panesOf, parseLayout, type DawLayout, type Pane } from './layout';
import { senesCommands } from './keys';
import { consolidateArr, duplicateArr, duplicateSlot, loopTo, quantiseClip, renameClip, setNotes, splitArr, toggleArr } from './edits';
import { useShortcuts } from '../shortcuts';
import { closeDawLink, openDawLink, type DawLink } from './link';
import type { LinkRole } from './sync';
import type { DawModel } from './transport';
import { Push2Chip } from '../push2';
import './daw.css';

export type View = Pane | 'split';
/** A leave waiting one tick (see the leave effect). */
const leaving = { id: 0 };
const QUANTS = [
  { value: '4', label: '1 bar' }, { value: '8', label: '2 bars' }, { value: '2', label: '1/2' }, { value: '1', label: '1/4' }, { value: '0', label: 'None' },
] as const;
/** Off until the design pass has a pick (then the picked looks ship as options, default first). */
const LOOK_MENU = false;

/** The pane a second window was opened for (#/daw?pane=arrangement), or null in the main window. */
function paneParam(): Pane | null {
  const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
  const p = q.get('pane');
  return p === 'session' || p === 'arrangement' ? p : null;
}

export interface DawPageProps {
  /** Design passes: draw in this look and view, inside a frame (no link, no focus grab, no Escape or Space keys). */
  look?: DawLook;
  view?: View;
  embedded?: boolean;
}

export default function DawPage({ look: lookProp, view: viewProp, embedded = false }: DawPageProps = {}) {
  const rig = useMemo(() => dawRig(demoSong()), []);
  const second = useMemo(() => (embedded ? null : paneParam()), [embedded]);
  const layoutKeyName = second ? `${LAYOUT_KEY}.window` : LAYOUT_KEY;
  const link = useMemo<DawLink | null>(() => (embedded ? null : openDawLink({ transport: rig.transport, start: () => rig.start() })), [embedded, rig]);
  const [role, setRole] = useState<LinkRole>(() => link?.role ?? 'host');
  useEffect(() => link?.onRole(setRole), [link]);
  const tr: DawModel = role === 'guest' && link ? link.mirror : rig.transport;
  const plays = role !== 'guest';
  const reduce = useReducedMotion();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [layout, act] = useReducer(layoutReducer, null, () => {
    if (viewProp) return { ...DEFAULT_LAYOUT, split: viewProp === 'split', view: viewProp === 'split' ? 'session' : viewProp };
    const saved = parseLayout(localStorage.getItem(layoutKeyName));
    return second && !localStorage.getItem(layoutKeyName) ? { ...saved, view: second, split: false } : saved;
  });
  const [lookState, setLook] = useState<DawLook>(lookOf);
  const look = lookProp ?? lookState;
  const [loading, setLoading] = useState(false);
  const [zoom, setZoom] = useState(6);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => { if (!embedded) localStorage.setItem(layoutKeyName, JSON.stringify(layout)); }, [layout, embedded, layoutKeyName]);
  useEffect(() => tr.subscribe(bump), [tr]);
  // Leaving: the window that plays hands the song to a second window if there is one (it keeps playing there), else
  // stops it. Closing the window does the same (pagehide). A hot update keeps the same rig and link.
  useEffect(() => {
    if (embedded) return;
    const bye = () => {
      const peers = link?.link.peers.length ?? 0;
      closeDawLink();
      if (plays || !peers) rig.transport.stop();
    };
    // StrictMode and hot updates unmount and mount again at once: wait a tick before leaving, and cancel on remount.
    if (leaving.id) { clearTimeout(leaving.id); leaving.id = 0; }
    addEventListener('pagehide', bye);
    return () => { removeEventListener('pagehide', bye); leaving.id = setTimeout(() => { leaving.id = 0; bye(); }, 0) as unknown as number; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Redraw while playing: every frame, or four times a second under Reduce Motion (the playhead steps, nothing glides).
  useEffect(() => {
    if (!tr.running) return;
    let raf = 0, timer: ReturnType<typeof setInterval> | null = null;
    const step = () => { tr.update(); bump(); };
    if (reduce) timer = setInterval(step, 250);
    else { const loop = () => { step(); raf = requestAnimationFrame(loop); }; raf = requestAnimationFrame(loop); }
    return () => { cancelAnimationFrame(raf); if (timer) clearInterval(timer); };
  }, [tr, tr.running, reduce]);
  // Keys: senes's keymap (keys.ts) on ozo's shortcut registry, so the cheat sheet, fetef and rebinding all see them.
  // The page supplies what each does (latest render's closure, through a ref).
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const reg = useShortcuts();
  const actions = useRef<Record<string, () => void>>({});
  const [renaming, setRenaming] = useState<{ clip: string; name: string } | null>(null);
  const renamingRef = useRef(renaming);
  renamingRef.current = renaming;
  const [draw, setDraw] = useState(false);
  useEffect(() => {
    if (embedded) return;
    root.current?.focus();
    const free = () => {
      const el = document.activeElement as HTMLElement | null;
      return !el || el === document.body || el === root.current || !!el.dataset.dawPane;
    };
    const run = Object.fromEntries(['daw.play', 'daw.record', 'daw.view', 'daw.split', 'daw.swap', 'daw.turn', 'daw.focus', 'daw.detail', 'daw.zoomIn', 'daw.zoomOut', 'daw.draw',
      'daw.duplicate', 'daw.splitClip', 'daw.consolidate', 'daw.deactivate', 'daw.loop', 'daw.rename', 'daw.quantise', 'daw.leave'].map((id) => [id, () => actions.current[id]?.()]));
    return reg.register(senesCommands(run, { on: () => !renamingRef.current && !!root.current?.isConnected, free }));
  }, [embedded, reg]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A command's first chord as the platform shows it (⌘D), for titles. */
  const hint = (id: string) => { const k = reg.keysOf(id)[0]; return k ? ` (${chordParts(k).join('')})` : ''; };
  const focusPane = (p: Pane) => requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-daw-pane="${p}"]`)?.focus());

  const leave = () => {
    if (second) { window.close(); return; }
    if (history.length > 1) history.back(); else navigate('/');
  };
  /** Sound is made only in the window that plays; a second window just sends the press. */
  const ready = async () => { if (!plays || rig.engines.every(Boolean)) return; setLoading(true); try { await rig.start(); } finally { setLoading(false); } };
  const toggle = async () => {
    if (tr.running) tr.stop();
    else { await ready(); tr.play(layoutRef.current.view === 'arrangement' && !layoutRef.current.split ? tr.view().pos : 0); }
  };
  const launch = async (t: number, s: number) => { await ready(); tr.launch(t, s); };
  const scene = async (s: number) => { await ready(); tr.launchScene(s); };
  const openWindow = () => {
    const other: Pane = layout.split ? 'arrangement' : layout.view === 'session' ? 'arrangement' : 'session';
    const url = `${location.pathname}${location.search}#/daw?pane=${other}`;
    window.open(url, `senes-${Date.now().toString(36)}`, 'popup=yes,width=1280,height=820');
  };

  if (role === 'guest' && link && !link.mirror.ready) return portal(<div className="daw" data-look={look}><p className="daw-wait">Joining the song in the other window…</p></div>, embedded);

  const song = tr.song;
  const v = tr.view();
  const sel = tr.selection;
  const name = (t: number) => instrumentById(song.tracks[t]!.instrument)?.name ?? song.tracks[t]!.instrument;
  const level = (t: number) => (plays && tr.running ? rig.level(t) : 0);
  const activePane: Pane = layout.split ? layout.focus : layout.view;
  /** The clip the edit keys act on: the selected arrangement clip's, or the selected slot's (by the active pane first). */
  const arrSel = sel.clip && song.arrangement.some((c) => c.id === sel.clip) ? sel.clip : null;
  const slotClip = sel.cell ? song.slots[sel.cell.t]?.[sel.cell.s] ?? null : null;
  const editClip = activePane === 'arrangement' ? (arrSel ? song.arrangement.find((c) => c.id === arrSel)!.clip : slotClip) : (slotClip ?? (arrSel ? song.arrangement.find((c) => c.id === arrSel)!.clip : null));
  const apply = (e: ReturnType<typeof duplicateArr>) => { if (e) tr.edit(e); return !!e; };
  actions.current = {
    'daw.play': () => void toggle(),
    'daw.record': () => tr.setRecording(!tr.recording),
    'daw.view': () => { if (layout.split) { const next = layout.focus === 'session' ? 'arrangement' : 'session'; act({ t: 'focusNext' }); focusPane(next); } else act({ t: 'view', view: layout.view === 'session' ? 'arrangement' : 'session' }); },
    'daw.split': () => act({ t: 'toggleSplit' }),
    'daw.swap': () => act({ t: 'swap' }),
    'daw.turn': () => act({ t: 'orientation' }),
    'daw.focus': () => { if (layout.split) { act({ t: 'focusNext' }); focusPane(layout.focus === 'session' ? 'arrangement' : 'session'); } },
    'daw.detail': () => act({ t: 'detail' }),
    'daw.zoomIn': () => setZoom((z) => Math.min(32, +(z * 1.25).toFixed(1))),
    'daw.zoomOut': () => setZoom((z) => Math.max(1.5, +(z / 1.25).toFixed(1))),
    'daw.draw': () => setDraw((d) => !d),
    'daw.duplicate': () => {
      if (activePane === 'arrangement' && arrSel) { apply(duplicateArr(song, arrSel)); return; }
      const d = sel.cell ? duplicateSlot(song, sel.cell.t, sel.cell.s) : null;
      if (d) { tr.edit(d); tr.setSelection({ cell: d.to }); }
    },
    'daw.splitClip': () => { if (arrSel) apply(splitArr(song, arrSel, v.pos)); },
    'daw.consolidate': () => { if (!arrSel) return; const e = consolidateArr(song, arrSel); if (e) { tr.edit(e); const a = e.arrangement!.find((c) => c.clip === e.clip); if (a) tr.setSelection({ clip: a.id }); } },
    'daw.deactivate': () => { if (activePane === 'arrangement' && arrSel) apply(toggleArr(song, arrSel)); else if (sel.cell) tr.stopTrack(sel.cell.t); },
    'daw.loop': () => { if (arrSel && apply(loopTo(song, arrSel))) tr.setLoopOn(true); },
    'daw.rename': () => { if (editClip) setRenaming({ clip: editClip, name: song.clips[editClip]?.name ?? '' }); },
    'daw.quantise': () => { if (editClip) apply(quantiseClip(song, editClip)); },
    'daw.leave': () => leave(),
  };
  const head = (t: number, inline: boolean) => (
    <TrackHeader label={song.tracks[t]!.name} detail={`${name(t)} · ${song.tracks[t]!.preset}`} color={song.tracks[t]!.color} inline={inline}
      muted={!!tr.muted[t]} soloed={!!tr.soloed[t]} armed={tr.armed[t] !== false} level={level(t)}
      onMute={(on) => tr.setMute(t, on)} onSolo={(on) => tr.setSolo(t, on)}
      onArm={v.recording ? (on) => tr.setArm(t, on) : undefined}
      onOpen={() => { tr.setSelection({ cell: { t, s: sel.cell?.t === t ? sel.cell.s : 0 } }); if (!layout.detail) act({ t: 'detail' }); }} />
  );

  const sessionCell = (t: number, s: number): SessionCell | null => {
    const id = song.slots[t]?.[s];
    const c = id ? song.clips[id] : null;
    if (!c) return null;
    const tv = v.tracks[t]!;
    const isPlaying = tv.playing?.scene === s;
    const isNext = typeof tv.next === 'object' && tv.next?.scene === s;
    const state = isNext && !isPlaying ? 'queued' : isPlaying ? (tv.next ? 'stopping' : v.recording && tr.armed[t] !== false ? 'recording' : 'playing') : 'stopped';
    return { label: c.name, color: song.tracks[t]!.color, state, progress: isPlaying ? tv.playing!.progress : 0, detail: `${c.length / BAR} bar${c.length === BAR ? '' : 's'}` };
  };
  const sceneState = (s: number) => {
    const has = song.tracks.map((_, t) => !!song.slots[t]?.[s]);
    if (v.tracks.some((x, t) => has[t] && typeof x.next === 'object' && x.next?.scene === s)) return 'queued' as const;
    if (has.some(Boolean) && v.tracks.every((x, t) => !has[t] || x.playing?.scene === s)) return 'playing' as const;
    return null;
  };

  const length = Math.max(songLength(song), Math.ceil((v.pos + 8 * BAR) / BAR) * BAR);
  const clips: Clip[] = song.arrangement.map((a) => {
    const c = song.clips[a.clip];
    const notes = c ? spanNotes(c, a.offset, a.length) : [];
    return { id: a.id, lane: a.track, start: a.start, length: a.length, label: `${a.off ? 'off · ' : ''}${c?.name ?? '?'}`, notes: a.off ? [] : notes, repeatEvery: c && c.length < a.length ? c.length : undefined, selected: a.id === sel.clip };
  });
  const editArr = (f: (arr: typeof song.arrangement) => typeof song.arrangement) => tr.edit({ arrangement: f(song.arrangement.map((c) => ({ ...c }))) });
  const fx = pops.all().filter((p) => !['dilid', 'dusud-binaural'].includes(p.id));

  // seven tracks fit a laptop screen at 148 px a column
  const colW = song.tracks.length > 5 ? 148 : 168;
  const sessionPane = (
    <div className="daw-session">
      <SessionGrid label={`${song.name}: session`} colWidth={colW} rowHeight={48}
        tracks={song.tracks.map((x, t) => ({ id: x.id, label: x.name, color: x.color, playing: !!v.tracks[t]!.playing, muted: !!tr.muted[t] }))}
        scenes={song.scenes.map((x, s) => ({ id: x.id, label: x.name, color: x.color, state: sceneState(s) }))}
        cell={sessionCell} selected={sel.cell} onSelect={(t, s) => tr.setSelection({ cell: { t, s } })}
        onLaunch={(t, s) => void launch(t, s)} onStop={(t) => tr.stopTrack(t)} onLaunchScene={(s) => void scene(s)} onStopAll={() => tr.stopAll()}
        head={(_x, t) => head(t, false)} />
      <div className="daw-mix" role="group" aria-label="Track volumes" style={{ gridTemplateColumns: `112px repeat(${song.tracks.length}, ${colW}px)` }}>
        {song.tracks.map((x, t) => (
          <Slider key={x.id} label={`${x.name} volume`} value={tr.volume[t] ?? 0.8} min={0} max={1} step={0.01} defaultValue={0.8} display={`${Math.round((tr.volume[t] ?? 0.8) * 100)}%`}
            onChange={(val) => tr.setVolume(t, val)} />
        ))}
      </div>
    </div>
  );
  const arrangementPane = (
    <div className="daw-arrangement">
      <div className="daw-arrbar">
        <PillButton size="sm" pressed={tr.loopOn} onClick={() => tr.setLoopOn(!tr.loopOn)} title={`Play the loop brace round (drag on the ruler to set it, Alt-click to clear; ${chordParts(reg.keysOf('daw.loop')[0] ?? 'Mod+l').join('')} loops the selected clip)`}>
          Loop {song.loop ? `${song.loop.start / BAR + 1}–${song.loop.end / BAR + 1}` : 'off'}
        </PillButton>
        <PillButton size="sm" onClick={() => tr.seek(0)}>To start</PillButton>
        <div className="daw-zoom" title={`Zoom${hint('daw.zoomOut')} out,${hint('daw.zoomIn')} in`}><Slider label="Zoom" value={zoom} min={1.5} max={32} step={0.5} defaultValue={6} display={`${zoom} px a beat`} onChange={setZoom} /></div>
      </div>
      <div style={{ '--cl-head-w': '200px' } as CSSProperties}>
        <ClipLanes label={`${song.name}: arrangement`} height={64} unitWidth={zoom} length={length}
          lanes={song.tracks.map((x, t) => ({ id: x.id, label: x.name, color: x.color, muted: !!tr.muted[t] }))}
          ruler={rulerMarks(length, zoom)} clips={clips} playhead={v.pos} loop={song.loop} snap={BAR / 4}
          laneHead={(_l, t) => head(t, true)}
          onSelect={(id) => tr.setSelection({ clip: id })} onOpen={(id) => { tr.setSelection({ clip: id }); if (!layout.detail) act({ t: 'detail' }); }} onSeek={(u) => tr.seek(Math.floor(u / BAR) * BAR)}
          onLoop={(l) => tr.edit({ loop: l })}
          onMove={(id, lane, start) => editArr((arr) => arr.map((c) => (c.id === id ? { ...c, track: lane, start } : c)))}
          onResize={(id, len) => editArr((arr) => arr.map((c) => (c.id === id ? { ...c, length: len } : c)))}
          onDuplicate={(id) => editArr((arr) => { const a = arr.find((c) => c.id === id); return a ? [...arr, { ...a, id: `${a.id}+${Date.now().toString(36)}`, start: a.start + a.length }] : arr; })}
          onDelete={(id) => { editArr((arr) => arr.filter((c) => c.id !== id)); tr.setSelection({ clip: null }); }} />
      </div>
    </div>
  );
  const paneOf = (p: Pane): ReactNode => (
    <div className="daw-pane" data-daw-pane={p} tabIndex={-1} aria-label={p === 'session' ? 'Session' : 'Arrangement'} data-focus={layout.split && layout.focus === p ? '' : undefined}
      onFocus={() => { if (layout.split && layout.focus !== p) act({ t: 'focusNext' }); }}>
      {p === 'session' ? sessionPane : arrangementPane}
    </div>
  );
  const [pa, pb] = panesOf(layout);
  const views = layout.split
    ? <SplitPane label="Session and Arrangement" orientation={layout.orientation} ratio={layout.ratio} onRatio={(r) => act({ t: 'ratio', ratio: r })}
        first={paneOf(pa)} second={paneOf(pb)} firstLabel={pa === 'session' ? 'Session' : 'Arrangement'} secondLabel={pb === 'session' ? 'Session' : 'Arrangement'} />
    : paneOf(layout.view);

  // The detail area: the selected track's device (engine, preset, volume) and its selected clip's notes.
  const dt = sel.cell?.t ?? song.arrangement.find((c) => c.id === sel.clip)?.track ?? 0;
  const dTrack = song.tracks[dt]!;
  const dClipId = sel.clip ? song.arrangement.find((c) => c.id === sel.clip)?.clip : sel.cell ? song.slots[sel.cell.t]?.[sel.cell.s] : null;
  const dClip = dClipId ? song.clips[dClipId] : null;
  const presets = instrumentById(dTrack.instrument)?.featured ?? [dTrack.preset];
  // Where the selected clip is playing now (its own beat), for the piano roll's playhead.
  const clipHead = (() => {
    if (!dClip || !tr.running) return null;
    const ptr = v.tracks[dt]?.playing;
    if (ptr && sel.cell && ptr.scene === sel.cell.s) return ptr.progress * dClip.length;
    const a = sel.clip ? song.arrangement.find((c) => c.id === sel.clip) : null;
    if (a && v.tracks[dt]?.followsArr && v.pos >= a.start && v.pos < a.start + a.length) return (v.pos - a.start + a.offset) % dClip.length;
    return null;
  })();
  const detail = (
    <div className="daw-detail" role="region" aria-label={`Detail: ${dTrack.name}`}>
      <div className="daw-device">
        <TrackHeader label={dTrack.name} detail={name(dt)} color={dTrack.color} muted={!!tr.muted[dt]} soloed={!!tr.soloed[dt]} level={level(dt)}
          onMute={(on) => tr.setMute(dt, on)} onSolo={(on) => tr.setSolo(dt, on)} onOpen={() => navigate(`/instruments/${dTrack.instrument}`)} />
        <Select label="Preset" layout="stack" value={dTrack.preset} options={(presets.includes(dTrack.preset) ? presets : [dTrack.preset, ...presets]).map((p) => ({ value: p, label: p }))}
          onChange={(p) => tr.setPreset(dt, p)} />
        <Slider label="Volume" value={tr.volume[dt] ?? 0.8} min={0} max={1} step={0.01} defaultValue={0.8} display={`${Math.round((tr.volume[dt] ?? 0.8) * 100)}%`} onChange={(val) => tr.setVolume(dt, val)} />
      </div>
      <div className="daw-clipview">
        {dClip && dClipId ? (
          <>
            <div className="daw-cliphead">
              <strong>{dClip.name}</strong>
              <span>{dClip.length / BAR} bars · {dClip.notes.length} notes</span>
              <PillButton size="sm" pressed={draw} onClick={() => setDraw(!draw)} title={`Draw notes with the pointer${hint('daw.draw')}`}>Draw</PillButton>
              <PillButton size="sm" onClick={() => apply(quantiseClip(song, dClipId))} title={`Snap the notes to sixteenths${hint('daw.quantise')}`}>Quantise</PillButton>
              <PillButton size="sm" onClick={() => setRenaming({ clip: dClipId, name: dClip.name })} title={`Rename the clip${hint('daw.rename')}`}>Rename</PillButton>
            </div>
            <PianoRoll label={`Clip ${dClip.name}`} notes={dClip.notes.map((x) => ({ t: x.t, len: x.len, pitch: x.note, vel: x.vel }))} length={dClip.length}
              unitWidth={Math.max(16, Math.min(64, 900 / dClip.length))} rowHeight={11} draw={draw} color={dTrack.color} scale={song.scale}
              playhead={clipHead} onChange={(ns) => apply(setNotes(song, dClipId, ns.map((x) => ({ t: x.t, len: x.len, note: x.pitch, vel: x.vel }))))} />
          </>
        ) : <p className="daw-hint">Select a clip in either view to edit its notes here.</p>}
      </div>
    </div>
  );
  const viewValue: View = layout.split ? 'split' : layout.view;

  const body = (
    <div ref={root} className="daw" data-embedded={embedded || undefined} data-look={look} data-view={viewValue} tabIndex={-1} role="region" aria-label="senes, session and arrangement">
      <header className="daw-bar">
        <div className="daw-title"><strong>senes</strong><span>{song.name}{plays ? '' : ' · follows the other window'}</span></div>
        <div className="daw-transport">
          <PlayButton playing={tr.running} stopKind="stop" onClick={() => void toggle()} label={{ play: loading ? 'Loading sounds' : 'Play', stop: 'Stop' }} />
          <PillButton size="sm" className="daw-rec" pressed={v.recording} onClick={() => tr.setRecording(!v.recording)} title={`Record session launches into the arrangement${hint('daw.record')}`}>
            <span className="daw-recdot" aria-hidden="true" /> Record
          </PillButton>
          <span className="daw-pos" aria-live="off">{posText(v.pos)}</span>
          <NumberField label="BPM" value={song.bpm} min={60} max={200} onChange={(b) => tr.setTempo(b)} />
          <Select label="Launch" layout="row" value={String(tr.quant)} options={QUANTS} onChange={(q) => tr.setQuant(Number(q))} />
        </div>
        <div className="daw-layout">
          <Segmented label="View" value={viewValue} options={[{ value: 'session', label: 'Session' }, { value: 'arrangement', label: 'Arrangement' }, { value: 'split', label: 'Split' }]}
            onChange={(x) => act(x === 'split' ? (layout.split ? { t: 'orientation' } : { t: 'toggleSplit' }) : { t: 'view', view: x })} />
          {layout.split ? (
            <>
              <Segmented label="Split" value={layout.orientation} options={[{ value: 'row', label: 'Side by side' }, { value: 'column', label: 'Stacked' }]}
                onChange={(o) => { if (o !== layout.orientation) act({ t: 'orientation' }); }} />
              <PillButton size="sm" onClick={() => act({ t: 'swap' })} title={`Swap the panes${hint('daw.swap')}`}>Swap</PillButton>
            </>
          ) : null}
          <PillButton size="sm" pressed={layout.detail} onClick={() => act({ t: 'detail' })} title={`The selected track's device and clip${hint('daw.detail')}`}>Detail</PillButton>
          {!second ? <PillButton size="sm" onClick={openWindow} title="Open the other view in its own window, kept in step with this one">New window</PillButton> : null}
        </div>
        <div className="daw-tools">
          {v.tracks.some((x) => !x.followsArr) ? <PillButton size="sm" onClick={() => tr.backToArrangement()} title="Every track plays the arrangement again from the next launch">Back to arrangement</PillButton> : null}
          {!embedded ? <Push2Chip model={rig.transport} rig={rig} toggle={toggle} active={plays} /> : null}
          <PillButton size="sm" onClick={() => ozoDock().toggle('lopol')} title="lopol, the looper pop">lopol</PillButton>
          <PillButton size="sm" onClick={() => ozoDock().toggle('mess')} title="punup, the punch-in pop (follows this transport)">punup</PillButton>
          {fx.length ? <Select label="FX pop" layout="bare" value="" options={[{ value: '', label: 'FX pop…' }, ...fx.map((p) => ({ value: p.id, label: p.title }))]} onChange={(id) => { if (id) openPop(id); }} /> : null}
          {/* The Look menu (DAW_LOOKS) appears once the owner has picked in the senes-look design pass. */}
          {LOOK_MENU ? <Select label="Look" layout="bare" value={look} options={DAW_LOOKS.map((l) => ({ value: l.id, label: l.label }))} onChange={(l) => { setLook(l); saveLook(l); }} /> : null}
          <PillButton size="sm" onClick={leave} title={second ? `Close this window${hint('daw.leave')}; the song keeps going in the other` : `Leave senes${hint('daw.leave')}`}>{second ? 'Close' : 'Leave'} <kbd>esc</kbd></PillButton>
        </div>
      </header>

      <main className="daw-main">
        {layout.detail
          ? <SplitPane label="Views and detail" orientation="column" ratio={layout.detailRatio} onRatio={(r) => act({ t: 'detailRatio', ratio: r })}
              first={views} second={detail} firstLabel="Views" secondLabel="Detail" min={0.25} />
          : views}
      </main>
      <footer className="daw-foot">
        <span>{activePane === 'session' ? 'Arrows walk the grid · Enter launches · Shift+Enter the scene · Backspace stops the track' : 'Drag clips · Shift+arrows resize · drag the ruler for the loop'}{draw ? ' · Draw mode' : ''}</span>
        <span>{[['daw.play', 'plays'], ['daw.view', 'views'], ['daw.split', 'splits'], ['daw.duplicate', 'duplicates'], ['daw.rename', 'renames']].map(([id, w]) => `${chordParts(reg.keysOf(id!)[0] ?? '').join('')} ${w}`).join(' · ')} · ? every key</span>
      </footer>
      <Dialog open={!!renaming} title="Rename clip" onClose={() => setRenaming(null)}
        actions={<><PillButton size="sm" onClick={() => setRenaming(null)}>Cancel</PillButton><PillButton size="sm" onClick={() => { if (renaming) apply(renameClip(song, renaming.clip, renaming.name)); setRenaming(null); }}>Rename</PillButton></>}>
        <form onSubmit={(e) => { e.preventDefault(); if (renaming) apply(renameClip(song, renaming.clip, renaming.name)); setRenaming(null); }}>
          <TextField label="Name" value={renaming?.name ?? ''} onChange={(name) => setRenaming((r) => (r ? { ...r, name } : r))} />
        </form>
      </Dialog>
    </div>
  );
  return portal(body, embedded);
}

/** Focused mode sits over the whole shell (rail included), under the pops: a portal to <body>, outside the shell's
 *  stacking and scroll containers. In a design pass it stays in its frame. */
function portal(body: ReactNode, embedded: boolean) {
  return embedded || typeof document === 'undefined' ? body : createPortal(body, document.body);
}

/** Bar.beat.sixteenth, from 1. */
function posText(pos: number): string {
  const p = Math.max(0, pos);
  return `${Math.floor(p / BAR) + 1}.${Math.floor(p % BAR) + 1}.${Math.floor((p % 1) * 4) + 1}`;
}

/** A clip's notes over a span of an arrangement clip (looped from `offset`), for the mini roll. */
function spanNotes(c: { length: number; notes: { t: number; len: number; note: number }[] }, offset: number, length: number) {
  const out: { t: number; len: number; pitch: number }[] = [];
  if (c.length <= 0) return out;
  for (let base = -offset; base < length && out.length < 400; base += c.length) {
    for (const n of c.notes) { const t = base + n.t; if (t >= 0 && t < length) out.push({ t, len: Math.min(n.len, length - t), pitch: n.note }); }
  }
  return out;
}
