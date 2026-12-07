// lopol's panel, the view only: it draws a snapshot and calls actions, so the dock (LopolDock.tsx) and the design
// pass (design-pass passes/lopol-look) draw the same thing. Three looks came out of that pass: 'rings' (suggested
// default: every track a ring in a row, the selected track's controls under them), 'lanes' (every track a strip in a
// list, like a small mixer) and 'deck' (the selected track as one big ring under its tape, the others small).
//
// The four main controls each wear one spectrum colour (DockPanel accents), and so does the value each changes:
// 1 Record (the length), 2 Level (dB), 3 Send (dB), 4 Retro (bars). Every control has MIDI learn (right-click).
import { useState, type ReactNode } from 'react';
import { ChoiceList, Collapsible, LoopRing, NumberField, PillButton, Segmented, Select, Slider, TextField, TrimView, type LoopRingState, type TrimMarks } from 'maia-ui';
import type { Quant, SyncMode } from './core';
import { LearnButton, LearnRange } from './Learn';
import type { LopolSnapshot, RetroFrom, TrackView } from './store';
import { TAPE_FORMATS, formatById, shelf, type TapeFormatId } from './tapes';
import { DEFAULT_TAPE_ART, FORMAT_TINT, TapeArt, type TapeArtStyle } from './TapeArt';

export type LopolLook = 'rings' | 'lanes' | 'deck';
export const LOPOL_LOOKS: readonly { id: LopolLook; name: string }[] = [{ id: 'rings', name: 'Rings' }, { id: 'lanes', name: 'Lanes' }, { id: 'deck', name: 'Deck' }];
export const DEFAULT_LOOK: LopolLook = 'rings';

export interface LopolActions {
  rec(i?: number): void; playStop(i?: number): void; undo(i?: number): void; redo(i?: number): void; clear(i?: number): void;
  half(i?: number): void; double(i?: number): void; reverse(i?: number): void; mute(i?: number): void;
  level(v: number, i?: number): void; send(db: number, i?: number): void; retro(i?: number): void; saveLoop(i?: number): void;
  select(i: number): void; setCount(n: number): void; setSync(s: SyncMode): void; setQuant(q: Quant): void; setBpm(b: number): void;
  setRetro(p: { bars?: number; from?: RetroFrom }): void; listen(id: string): void; setSendTo(id: string): void;
  playAll(): void; stopAll(): void; start(): void;
  newTape(f: TapeFormatId): void; loadTape(id: string): void; eject(): void; saveTape(): void; renameTape(id: string, name: string): void;
  setFormat(id: string, f: TapeFormatId): void; eraseTape(id: string): void; restoreTape(id: string): void;
  trim?(i: number): Promise<{ l: Float32Array; r: Float32Array; seconds: number } | null>;
  applyTrim?(i: number, m: TrimMarks): void;
  say(t: string): void;
}

export interface LopolPanelProps {
  s: LopolSnapshot;
  a: LopolActions;
  position: (i: number) => number | null;
  progress: (i: number) => number | null;
  look?: LopolLook;
  art?: TapeArtStyle;
}

/** The ring's state words for a track (muted shows as muted while it plays). */
export const ringState = (t: TrackView): LoopRingState => (t.mute && (t.state === 'playing' || t.state === 'overdub') ? 'muted' : t.state);
export const TRACK_COLOUR = (i: number) => `var(--track-${[7, 2, 4, 10, 9, 5, 1, 11][i] ?? 7})`;

/** A length in bars when the tempo is known, else seconds. */
export function lengthWords(frames: number, sr: number, tempo: number | null): string {
  if (frames <= 0) return '—';
  const sec = frames / sr;
  if (tempo) { const bars = sec / ((60 * 4) / tempo); const r = Math.round(bars * 4) / 4; return `${r % 1 ? r : r.toFixed(0)} bar${r === 1 ? '' : 's'}`; }
  return `${sec.toFixed(1)} s`;
}
const dbWords = (db: number) => (db <= -60 ? 'off' : `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`);
const levelDb = (g: number) => (g <= 0.001 ? -60 : 20 * Math.log10(g));
const STATE_WORDS: Record<string, string> = { empty: 'empty', armed: 'on the bar…', recording: 'rec', playing: 'play', overdub: 'dub', stopped: 'stop', muted: 'muted' };
const SR = 48000;

function RecButton({ t, a, small }: { t: TrackView; a: LopolActions; small?: boolean }) {
  const word = t.state === 'empty' ? 'Record' : t.state === 'armed' ? 'Cancel' : t.state === 'recording' ? 'Play' : t.state === 'overdub' ? 'Stop dub' : 'Overdub';
  return (
    <LearnButton id="sel.rec" label="Record / overdub" onPress={() => a.rec()} note={a.say}>
      <span data-accent="1" style={{ display: 'contents' }}>
        <PillButton size={small ? 'sm' : undefined} className="lopol-rec" data-state={t.state} onClick={() => a.rec()} aria-label={`${word}, track ${t.index + 1}`}>
          <span className="lopol-rec-dot" aria-hidden="true" /> {word}
        </PillButton>
      </span>
    </LearnButton>
  );
}

function Ring({ t, s, a, position, progress, size, variant = 'ring' }: { t: TrackView; s: LopolSnapshot; a: LopolActions; position: LopolPanelProps['position']; progress: LopolPanelProps['progress']; size: number; variant?: 'ring' | 'strip' }) {
  const sel = s.selected === t.index;
  return (
    <LearnButton id={`t${t.index + 1}.rec`} label={`Track ${t.index + 1} record`} onPress={() => a.rec(t.index)} note={a.say}>
      <LoopRing label={`Track ${t.index + 1}`} detail={lengthWords(t.span, SR, s.tempo)} state={ringState(t)} variant={variant} size={size}
        colour={TRACK_COLOUR(t.index)} reverse={t.reverse} version={t.version} className="lopol-ring"
        peaks={() => t.peaks} position={() => position(t.index)} progress={() => progress(t.index)}
        onPress={() => (sel ? a.rec(t.index) : a.select(t.index))} pressed={sel}
        title={sel ? 'Record, play or overdub this track (right-click: MIDI learn)' : `Select track ${t.index + 1}`}
        caption={<><b>{t.index + 1}</b> {STATE_WORDS[ringState(t)]}</>} />
    </LearnButton>
  );
}

/** The selected track's four colour-mapped controls, and its small buttons. */
function TrackControls({ s, a }: { s: LopolSnapshot; a: LopolActions }) {
  const t = s.tracks[s.selected]!;
  const has = t.len > 0;
  const lv = levelDb(t.level);
  return (
    <div className="lopol-controls">
      <div className="lopol-main">
        <div className="lopol-main-cell">
          <RecButton t={t} a={a} />
          <span className="accent-value" data-accent="1">{t.state === 'recording' ? 'recording…' : lengthWords(t.span, SR, s.tempo)}</span>
        </div>
        <div className="lopol-main-cell" data-accent="2">
          <LearnRange id="sel.level" spec={{ label: 'Level', min: -60, max: 6, step: 0.5, default: 0 }} onValue={(db) => a.level(db <= -60 ? 0 : 10 ** (db / 20))} note={a.say}>
            <Slider label="Level" value={Math.max(-60, Math.min(6, lv))} min={-60} max={6} step={0.5} defaultValue={0} display={dbWords(lv)} onChange={(db) => a.level(db <= -60 ? 0 : 10 ** (db / 20))} />
          </LearnRange>
          <span className="accent-value" data-accent="2">{dbWords(lv)}</span>
        </div>
        <div className="lopol-main-cell" data-accent="3">
          <LearnRange id="sel.send" spec={{ label: 'Send', min: -60, max: 0, step: 0.5, default: -60 }} onValue={(db) => a.send(db)} note={a.say}>
            <Slider label="Send" value={t.send} min={-60} max={0} step={0.5} defaultValue={-60} display={dbWords(t.send)} onChange={(db) => a.send(db)} />
          </LearnRange>
          <span className="accent-value" data-accent="3">{dbWords(t.send)} to {s.sendTo.replace(/^bus:/, '')}</span>
        </div>
        <div className="lopol-main-cell" data-accent="4">
          <LearnButton id="sel.retro" label="Loop what I just played" onPress={() => a.retro()} note={a.say}>
            <PillButton size="sm" onClick={() => a.retro()} title="Loop what I just played: the last bars of the look-back, onto this track, in time (⌥B)">↺ Retro</PillButton>
          </LearnButton>
          <Segmented label="Retro bars" value={String(s.retroBars)} options={[1, 2, 4, 8].map((b) => ({ value: String(b), label: String(b) }))} onChange={(v) => a.setRetro({ bars: Number(v) })} />
          <span className="accent-value" data-accent="4">{s.retroBars} bar{s.retroBars > 1 ? 's' : ''} back</span>
        </div>
      </div>
      <div className="lopol-buttons" role="group" aria-label={`Track ${t.index + 1}`}>
        {([
          ['play', t.state === 'playing' || t.state === 'overdub' ? '■ Stop' : '▶ Play', () => a.playStop(), !has, 'Play or stop (⌥S)'],
          ['undo', '↶ Undo', () => a.undo(), !t.undo && t.state !== 'recording' && t.state !== 'armed', 'Undo (⌥Z)'],
          ['redo', '↷ Redo', () => a.redo(), !t.redo, 'Redo (⌥⇧Z)'],
          ['half', '½', () => a.half(), !has, 'Half length (⌥-)'],
          ['double', '×2', () => a.double(), !has, 'Double length (⌥=)'],
          ['reverse', t.reverse ? '◀ Rev' : '▶ Fwd', () => a.reverse(), !has, 'Reverse (⌥V)'],
          ['mute', t.mute ? 'Unmute' : 'Mute', () => a.mute(), false, 'Mute (⌥K)'],
          ['clear', 'Clear', () => a.clear(), !has && t.state === 'empty', 'Clear the track; undo brings it back (⌥X)'],
          ['save', 'Save to Staging', () => a.saveLoop(), !has || s.busy, 'Save this loop as a capture: Staging, nothing reaches the Pool without a yes (⌥⇧S)'],
        ] as const).map(([id, label, run, off, title]) => (
          <LearnButton key={id} id={`sel.${id}`} label={title.replace(/ \(.*\)$/, '')} onPress={run} note={a.say}>
            <PillButton size="sm" disabled={off} onClick={run} title={`${title}. Right-click: MIDI learn`} pressed={(id === 'mute' && t.mute) || (id === 'reverse' && t.reverse) ? true : undefined}>{label}</PillButton>
          </LearnButton>
        ))}
      </div>
    </div>
  );
}

function SyncRow({ s, a }: { s: LopolSnapshot; a: LopolActions }) {
  return (
    <div className="lopol-sync">
      <Segmented label="Sync" value={s.sync} options={[{ value: 'free', label: 'First loop' }, { value: 'transport', label: 'Transport' }]} onChange={(v) => a.setSync(v as SyncMode)} />
      <Select label="Quantise" layout="bare" value={s.quant} options={[{ value: 'bar', label: 'On the bar' }, { value: 'beat', label: 'On the beat' }, { value: 'off', label: 'Free' }]} onChange={(v) => a.setQuant(v as Quant)} />
      <span className="lopol-tempo" title={s.clock}>{s.tempo ? `${s.tempo.toFixed(1)} BPM` : '— BPM'} <small>{s.clock}</small></span>
      {s.sync === 'transport' && !s.clock.startsWith('Live') && (
        <NumberField label="BPM" value={s.bpm} min={40} max={240} step={0.1} onChange={(v) => a.setBpm(v || 120)} />
      )}
    </div>
  );
}

function TapeHead({ s, a, art }: { s: LopolSnapshot; a: LopolActions; art: TapeArtStyle }) {
  const t = s.shelf.tapes.find((x) => x.id === s.shelf.loaded) ?? null;
  const f = formatById(t?.format ?? 'clean');
  return (
    <div className="lopol-tapehead">
      <TapeArt format={f.id} style={art} size={30} title={`${f.name} tape`} />
      <span className="lopol-tapename"><b>{t ? t.name : 'No tape'}</b><small>{t ? f.line : 'Loops play clean; New tape gives them a character'}</small></span>
      {t && <PillButton size="sm" onClick={() => a.eject()} title="Eject: its loops stay on the tape">Eject</PillButton>}
    </div>
  );
}

function Tapes({ s, a, art }: { s: LopolSnapshot; a: LopolActions; art: TapeArtStyle }) {
  const [fmt, setFmt] = useState<TapeFormatId>('warm4');
  const live = shelf.live(s.shelf), rejected = shelf.rejected(s.shelf);
  return (
    <Collapsible title="Tapes" meta={`${live.length} of 8`}>
      <ul className="lopol-tapes">
        {live.map((t) => (
          <li key={t.id} data-loaded={s.shelf.loaded === t.id ? '' : undefined}>
            <TapeArt format={t.format} style={art} size={26} title={formatById(t.format).name} />
            <TextField label={`Name of ${t.name}`} value={t.name} onChange={(v) => a.renameTape(t.id, v)} />
            <Select label="Format" layout="bare" value={t.format} options={TAPE_FORMATS.map((f) => ({ value: f.id, label: f.name }))} onChange={(v) => a.setFormat(t.id, v as TapeFormatId)} />
            {s.shelf.loaded === t.id ? <PillButton size="sm" onClick={() => a.saveTape()}>Save</PillButton> : <PillButton size="sm" onClick={() => a.loadTape(t.id)}>Load</PillButton>}
            <PillButton size="sm" danger onClick={() => a.eraseTape(t.id)} title="Erase: moves it to Rejected, never deleted">Erase</PillButton>
          </li>
        ))}
      </ul>
      <div className="lopol-newtape">
        <ChoiceList label="Format for a new tape" value={fmt} onChange={(v) => setFmt(v as TapeFormatId)}
          choices={TAPE_FORMATS.map((f) => ({ id: f.id, name: f.name, color: FORMAT_TINT[f.id] }))} />
        <span className="lopol-formatline"><TapeArt format={fmt} style={art} size={26} /> {formatById(fmt).line}</span>
        <PillButton size="sm" disabled={live.length >= 8} onClick={() => a.newTape(fmt)}>New tape</PillButton>
      </div>
      {rejected.length > 0 && (
        <Collapsible title="Rejected" meta={`${rejected.length} kept`}>
          <ul className="lopol-tapes" data-rejected="">
            {rejected.map((t) => (
              <li key={t.id}><TapeArt format={t.format} style={art} size={22} /><span>{t.name}</span>
                <PillButton size="sm" disabled={live.length >= 8} onClick={() => a.restoreTape(t.id)}>Put back</PillButton></li>
            ))}
          </ul>
        </Collapsible>
      )}
    </Collapsible>
  );
}

function Trim({ s, a }: { s: LopolSnapshot; a: LopolActions }) {
  const [clip, setClip] = useState<{ i: number; l: Float32Array; r: Float32Array; seconds: number } | null>(null);
  const [marks, setMarks] = useState<TrimMarks>({ start: 0, loop: 0, end: 1, fade: 0 });
  const t = s.tracks[s.selected]!;
  if (!a.trim) return null;
  const show = async () => { const c = await a.trim!(s.selected); if (c) { setClip({ i: s.selected, ...c }); setMarks({ start: 0, loop: 0, end: 1, fade: 0 }); } else a.say('Nothing on that track to trim'); };
  return (
    <Collapsible title="Trim" meta={`track ${s.selected + 1}`}>
      {clip && clip.i === s.selected ? (
        <>
          <TrimView channels={[clip.l, clip.r]} label={`Loop ${clip.i + 1}`} seconds={clip.seconds} tune={0} gain={levelDb(t.level)} marks={marks} onMarks={setMarks} />
          <div className="lopol-buttons">
            <PillButton size="sm" onClick={() => a.applyTrim?.(clip.i, marks)} title="Crop the loop to start..end, playing from the loop marker, with the fade (undo brings it back)">Apply trim</PillButton>
            <PillButton size="sm" onClick={() => void show()}>Reload</PillButton>
          </div>
        </>
      ) : <PillButton size="sm" disabled={t.len <= 0} onClick={() => void show()}>Show loop {s.selected + 1}</PillButton>}
    </Collapsible>
  );
}

function Setup({ s, a }: { s: LopolSnapshot; a: LopolActions }) {
  return (
    <Collapsible title="Input and output" meta={s.inputs.find((x) => x.id === s.input)?.label ?? s.input}>
      <Select label="Listen to" value={s.input} options={(s.inputs.length ? s.inputs : [{ id: s.input, label: s.input }]).map((x) => ({ value: x.id, label: x.label }))} onChange={(v) => a.listen(v)} wide />
      <Select label="Sends go to" value={s.sendTo} options={[{ value: 'bus:reverb', label: 'Reverb' }, { value: 'bus:delay', label: 'Delay' }]} onChange={(v) => a.setSendTo(v)} wide />
      <Segmented label="Tracks" showLabel value={String(s.count)} options={['4', '6', '8'].map((n) => ({ value: n, label: n }))} onChange={(v) => a.setCount(Number(v))} />
      <Segmented label="Retro from" showLabel value={s.retroFrom} options={[{ value: 'input', label: 'lopol input' }, { value: 'capture', label: 'Capture buffer' }]} onChange={(v) => a.setRetro({ from: v as RetroFrom })} />
      <p className="lopol-note">Each track plays into its own channel (lopol 1…8) on the lopol bus, and is a Playground node: audio in, rec and play gates, audio out.</p>
    </Collapsible>
  );
}

export function LopolPanel({ s, a, position, progress, look = DEFAULT_LOOK, art = DEFAULT_TAPE_ART }: LopolPanelProps) {
  const tracks = s.tracks.slice(0, s.count);
  const sel = s.tracks[s.selected]!;
  const P = { s, a, position, progress };
  let body: ReactNode;
  if (look === 'lanes') body = (
    <div className="lopol-lanes">
      {tracks.map((t) => <Ring key={t.index} t={t} {...P} size={30} variant="strip" />)}
    </div>
  );
  else if (look === 'deck') body = (
    <div className="lopol-deck">
      <Ring t={sel} {...P} size={150} />
      <div className="lopol-deck-row">{tracks.filter((t) => t.index !== s.selected).map((t) => <Ring key={t.index} t={t} {...P} size={46} />)}</div>
    </div>
  );
  else body = <div className="lopol-rings" data-count={s.count}>{tracks.map((t) => <Ring key={t.index} t={t} {...P} size={68} />)}</div>;
  return (
    <div className="lopol" data-look={look}>
      <TapeHead s={s} a={a} art={art} />
      <SyncRow s={s} a={a} />
      {body}
      <TrackControls s={s} a={a} />
      <div className="lopol-all">
        <LearnButton id="all.play" label="Play every stopped track" onPress={() => a.playAll()} note={a.say}><PillButton size="sm" onClick={() => a.playAll()} title="⌥A" aria-label="Play every stopped track">▶ All</PillButton></LearnButton>
        <LearnButton id="all.stop" label="Stop every track" onPress={() => a.stopAll()} note={a.say}><PillButton size="sm" onClick={() => a.stopAll()} title="⌥⇧A" aria-label="Stop every track">■ All</PillButton></LearnButton>
        {!s.started && <PillButton size="sm" onClick={() => a.start()} title="Make lopol's tracks on the bus and start listening">Start lopol</PillButton>}
      </div>
      {s.message.text && <p className="lopol-msg" role="status" aria-live="polite" data-error={s.message.error ? '' : undefined}>{s.message.text}</p>}
      <Tapes s={s} a={a} art={art} />
      <Trim s={s} a={a} />
      <Setup s={s} a={a} />
    </div>
  );
}

/** The folded strip: a tiny ring per track and the selected track's record button. */
export function LopolStrip({ s, a, position, progress }: Omit<LopolPanelProps, 'look' | 'art'>) {
  return (
    <span className="lopol-strip">
      {s.tracks.slice(0, s.count).map((t) => (
        <LoopRing key={t.index} label={`Track ${t.index + 1}`} state={ringState(t)} size={22} colour={TRACK_COLOUR(t.index)} reverse={t.reverse} version={t.version}
          peaks={() => t.peaks} position={() => position(t.index)} progress={() => progress(t.index)} className={s.selected === t.index ? 'lopol-strip-sel' : undefined} />
      ))}
      <RecButton t={s.tracks[s.selected]!} a={a} small />
      <span className="lopol-strip-tempo">{s.tempo ? `${s.tempo.toFixed(0)} BPM` : 'free'}</span>
    </span>
  );
}
