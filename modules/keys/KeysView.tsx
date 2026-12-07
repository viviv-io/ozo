// The Keys view: an on-screen piano, MIDI input from your controllers, live chord naming and key detection of what
// you play, scale highlighting, and a progression strip. Used by ozo's Keys page and the isolated demo (demo.html).
// Everything here runs on script (no model). MIDI is input only: nothing is ever sent to a device.
// Below the strip, Progressions (ProgressionsPanel.tsx) plays a progression as a band and hands its parts to Live as MIDI files.
import { CaptureMount } from '../capture/Mount';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PAD_KEYS_4X4, padKeyIndex, TextLink } from 'maia-ui';
import { InstrumentPicker } from '../instruments/InstrumentPicker';
import { PadSection } from '../pads/PadSection';
import { gmVoice } from '../synths/drums/gm';
import {
  type Key, type MidiEvent, MidiKeys, NoteHistory, PROGRESSIONS, SCALES, detectKey, familyOf, findProgressions, intervalName, keyChords,
  keyName, keyPitchClasses, nameChord, parseKey, pcName, pitchName, realize, scaleById, songflowKey, velocityLevel, voiceLead,
} from 'theory';
import { Piano } from './Piano';
import { KeysSynth, SOUNDS, type SoundId } from './synth';
import { useMidiInput } from './useMidiInput';
import { MidiChip } from './MidiChip';
import { qwertyNote } from './qwerty';
import { ProgressionsPanel } from './ProgressionsPanel';
import { getEngine, instrumentById } from '../instruments/registry';
import { EngineIcon } from '../../src/brand/engine-icons/EngineIcon';
import { loadPrefs, savePrefs, type PadPrefs } from '../instruments/prefs';
import { mapMidi } from '../instruments/midi';
import './keys.css';

/** Every control here and what it runs on (AGENTS.md, "Say what needs AI"). */
export const SETTINGS = [
  { id: 'midi', label: 'Listen to MIDI controllers', runs_on: 'script', model: null },
  { id: 'chord', label: 'Live chord naming', runs_on: 'script', model: null },
  { id: 'key', label: 'Live key detection', runs_on: 'script', model: null },
  { id: 'scale', label: 'Scale highlighting', runs_on: 'script', model: null },
  { id: 'progression', label: 'Progression strip', runs_on: 'script', model: null },
  { id: 'sound', label: 'Sound: the built-in Web Audio synth, or any engine on the Instruments page (wawaw, tabat, vovov, pipip, ziriz, humuh, tumut and those added later)', runs_on: 'script', model: null },
] as const;

const SCALE_CHOICES = SCALES.filter((s) => s.steps.length >= 5 && s.steps.length <= 8);
const TONICS = Array.from({ length: 12 }, (_, i) => i);

type Source = 'midi' | 'mouse' | 'qwerty';

export function KeysView({ standalone = false }: { standalone?: boolean }) {
  const synth = useRef(new KeysSynth());
  const midiKeys = useRef(new MidiKeys());
  const history = useRef(new NoteHistory(20_000));
  const [held, setHeld] = useState<Map<number, Source>>(new Map());
  const [tick, setTick] = useState(0);
  const [low, setLow] = useState(36);
  const [span, setSpan] = useState(61);
  const [sound, setSound] = useState<SoundId>('warm');
  /** A registry engine the notes play through ('' = the built-in sounds). */
  const [engineId, setEngineId] = useState('');
  const [engineState, setEngineState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [volume, setVolume] = useState(0.6);
  const [key, setKey] = useState<Key>(() => parseKey('B harmonic minor')!);
  const [follow, setFollow] = useState(true);
  const [progText, setProgText] = useState('dark-cadence');
  const [sevenths, setSevenths] = useState(false);
  const [focus, setFocus] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [bpm, setBpm] = useState(90);
  const [baseOctave, setBaseOctave] = useState(4);
  // The pad section's placement, base note and key map, shared with the Instruments player (per machine).
  const [pads, setPadsState] = useState<PadPrefs>(() => loadPrefs().pads);
  const setPads = useCallback((f: (p: PadPrefs) => PadPrefs) => setPadsState((p) => { const n = f(p); savePrefs({ ...loadPrefs(), pads: n }); return n; }), []);
  const padKeysOn = pads.keys && !pads.collapsed;

  const high = low + span - 1;
  const bump = () => setTick((t) => t + 1);

  const down = useCallback((note: number, level: number, src: Source) => {
    synth.current.noteOn(note, level);
    history.current.on(note, performance.now(), Math.round(level * 127));
    setHeld((h) => new Map(h).set(note, src));
  }, []);
  const up = useCallback((note: number, src: Source, sound = true) => {
    if (sound) synth.current.noteOff(note);
    history.current.off(note, performance.now());
    setHeld((h) => { if (h.get(note) !== src) return h; const m = new Map(h); m.delete(note); return m; });
  }, []);

  // MIDI: keys, the sustain pedal and all-notes-off. Pedal-held notes stay lit and sounding until the pedal lifts.
  const onMidi = useCallback((ev: MidiEvent) => {
    const k = midiKeys.current;
    if (ev.kind === 'on') { k.press(ev.note); down(ev.note, velocityLevel(ev.velocity), 'midi'); }
    else if (ev.kind === 'off') { if (k.lift(ev.note)) up(ev.note, 'midi'); else history.current.off(ev.note, performance.now()); }
    else if (ev.kind === 'sustain') { for (const n of k.setPedal(ev.down)) up(n, 'midi'); }
    else { for (const n of k.sounding()) up(n, 'midi'); k.clear(); }
  }, [down, up]);
  // The pitch wheel bends the chosen engine (the built-in sounds have no wheel).
  const onRaw = useCallback((data: Uint8Array) => {
    const ev = mapMidi(data);
    if (ev?.kind === 'bend') synth.current.route.current?.pitchBend?.(ev.semis);
  }, []);
  const midi = useMidiInput(onMidi, onRaw, { scope: 'keys' });

  const chooseSound = useCallback((value: string) => {
    if (!value.startsWith('eng:')) {
      setEngineId(''); setEngineState('idle');
      synth.current.setEngine(null);
      setSound(value as SoundId);
      return;
    }
    const id = value.slice(4);
    setEngineId(id); setEngineState('loading');
    getEngine(id).then((e) => {
      // The preset last used on the Instruments page, if any.
      const last = loadPrefs().presets[id];
      if (last && e.presets.some((p) => p.name === last)) e.loadPreset(last);
      synth.current.setEngine(e);
      setEngineState('idle');
    }, (err: unknown) => { console.error('keys: could not load', id, err); setEngineState('error'); synth.current.setEngine(null); });
  }, []);

  // Computer keyboard.
  useEffect(() => {
    const noteOf = (e: KeyboardEvent) => qwertyNote(e.key, baseOctave);
    const kd = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || (e.target instanceof Element && e.target.closest('input, select, textarea, [role="combobox"]'))) return;
      if (padKeysOn && padKeyIndex(PAD_KEYS_4X4, e.key) >= 0) return; // the pads own these keys while their map is on
      if (e.key === 'z') { setBaseOctave((o) => Math.max(1, o - 1)); return; }
      if (e.key === 'x') { setBaseOctave((o) => Math.min(7, o + 1)); return; }
      const n = noteOf(e); if (n !== null) { e.preventDefault(); down(n, 0.75, 'qwerty'); }
    };
    const ku = (e: KeyboardEvent) => { if (padKeysOn && padKeyIndex(PAD_KEYS_4X4, e.key) >= 0) return; const n = noteOf(e); if (n !== null) up(n, 'qwerty'); };
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);
    return () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); };
  }, [baseOctave, down, up, padKeysOn]);

  useEffect(() => { synth.current.sound = sound; }, [sound]);
  useEffect(() => { synth.current.setVolume(volume); }, [volume]);
  // Key detection fades with time, so recompute it every second as well as on every note.
  useEffect(() => { const id = setInterval(bump, 1000); return () => clearInterval(id); }, []);
  useEffect(() => () => synth.current.allOff(), []);

  const heldNotes = useMemo(() => [...held.keys()].sort((a, b) => a - b), [held]);
  const chords = useMemo(() => (heldNotes.length >= 2 ? nameChord(heldNotes, { limit: 4 }) : []), [heldNotes]);
  const detection = useMemo(() => detectKey(history.current.weighted(performance.now())), [tick, held]);
  useEffect(() => {
    if (follow && detection.best && !detection.low && history.current.size >= 6) {
      const b = detection.best;
      if (b.tonic !== key.tonic || b.scale.id !== key.scale.id) setKey({ tonic: b.tonic, scale: b.scale });
    }
  }, [follow, detection, key]);

  const scalePcs = useMemo(() => new Set(keyPitchClasses(key)), [key]);
  const progressions = useMemo(() => findProgressions({ key }), [key]);
  const prog = useMemo(() => {
    try { return { chords: realize(progText, key, { sevenths }), error: '' }; } catch (e) { return { chords: [], error: (e as Error).message }; }
  }, [progText, key, sevenths]);
  const voiced = useMemo(() => voiceLead(prog.chords.map((c) => c.pcs), { low: 52, high: 76 }), [prog]);
  const diatonic = useMemo(() => keyChords(key, { sevenths }), [key, sevenths]);
  const heldPcs = new Set(heldNotes.map((n) => n % 12));
  const matches = (pcs: readonly number[]) => heldPcs.size >= 2 && pcs.every((p) => heldPcs.has(p)) && [...heldPcs].every((p) => pcs.includes(p));

  const playChord = useCallback((i: number) => {
    const v = voiced[i];
    if (!v) return;
    setFocus(i);
    synth.current.chord(v.pitches, (60 / bpm) * 4 * 0.95);
  }, [voiced, bpm]);

  // The progression loop: one chord per bar at the tempo.
  useEffect(() => {
    if (!playing || !voiced.length) return;
    let i = 0;
    playChord(0);
    const id = setInterval(() => { i = (i + 1) % voiced.length; playChord(i); }, (60 / bpm) * 4 * 1000);
    return () => clearInterval(id);
  }, [playing, voiced, bpm, playChord]);

  const focusPcs = new Set(focus !== null && prog.chords[focus] ? prog.chords[focus]!.pcs : []);
  const best = chords[0];
  const kname = keyName(key.tonic, key.scale);
  const confPct = Math.round(detection.confidence * 100);

  return (
    <div className={`keys${standalone ? ' keys-standalone' : ''}`}>
      <header className="keys-top">
        <div>
          <h1>Keys</h1>
          <MidiChip scope="keys" scopeName="Keys" />
          <p className="keys-line">Play your MIDI controllers or the keys below: the chord and key are named as you play, the scale is lit, and a progression waits to be tried.</p>
        </div>
        <span className="keys-badge" title="No model: plain script">runs on script</span>
      </header>

      <section className="keys-row">
        <div className="keys-card keys-midi">
          <h2>MIDI in</h2>
          {midi.status.state === 'unsupported' && <p className="keys-dim">This browser cannot hear MIDI. Chrome, Edge, Brave or Firefox can.</p>}
          {midi.status.state === 'off' && <button className="keys-btn" onClick={() => { synth.current.ensure(); midi.start(); }}>Turn on MIDI (for every synth)</button>}
          {midi.status.state === 'asking' && <p className="keys-dim">Asking the browser for MIDI access… answer its prompt.</p>}
          {midi.status.state === 'denied' && <p className="keys-warn">MIDI access was refused{midi.status.error ? ` (${midi.status.error})` : ''}. Allow it in the browser's site settings, then reload.</p>}
          {midi.status.state === 'on' && (
            midi.status.devices.length === 0 ? <p className="keys-dim">No MIDI inputs yet. Plug one in and it appears here.</p> : (
              <ul className="keys-devices">
                {midi.status.devices.map((d) => (
                  <li key={d.id} className={d.connected ? '' : 'gone'}>
                    <span className={`keys-light${performance.now() - d.last < 300 ? ' on' : ''}`} aria-hidden />
                    <b>{d.name}</b>{d.manufacturer && <span className="keys-dim"> · {d.manufacturer}</span>}{!d.connected && <span className="keys-dim"> (unplugged)</span>}
                  </li>
                ))}
              </ul>
            )
          )}
          <p className="keys-dim keys-small">Input only: nothing is sent to your synths. Computer keys A to ' play from C{baseOctave} (Z and X change octave).</p>
        </div>

        <div className="keys-card keys-now" aria-live="polite">
          <h2>Playing</h2>
          <div className="keys-chord">{best ? best.symbol : heldNotes.length === 1 ? pitchName(heldNotes[0]!) : heldNotes.length === 0 ? '—' : ''}</div>
          <div className="keys-dim keys-small">
            {heldNotes.length === 2 ? intervalName(heldNotes[1]! - heldNotes[0]!) : chords.slice(1).map((c) => c.symbol).join(' · ') || ' '}
          </div>
          <div className="keys-notes">{heldNotes.map((n) => pitchName(n)).join(' ') || 'no notes held'}</div>
        </div>

        <div className="keys-card keys-key">
          <h2>Key</h2>
          <div className="keys-detected">
            <span>Heard: <b>{detection.best ? detection.best.name : '—'}</b></span>
            {detection.best && <span className={detection.low ? 'keys-warn' : 'keys-dim'}>{detection.low ? 'low confidence: a guess' : `${confPct}% sure`}</span>}
          </div>
          <div className="keys-meter" aria-hidden><i style={{ width: `${Math.min(100, confPct)}%` }} /></div>
          <div className="keys-keyset">
            <select aria-label="Tonic" value={key.tonic} onChange={(e) => { setFollow(false); setKey({ tonic: Number(e.target.value), scale: key.scale }); }}>
              {TONICS.map((t) => <option key={t} value={t}>{pcName(t)}</option>)}
            </select>
            <select aria-label="Scale" value={key.scale.id} onChange={(e) => { setFollow(false); setKey({ tonic: key.tonic, scale: scaleById(e.target.value)! }); }}>
              {SCALE_CHOICES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <label className="keys-check"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> follow what I play</label>
          </div>
          <div className="keys-dim keys-small">Lit: {kname}{songflowKey(key) ? '' : ' (songflow has no name for this scale)'} · <button className="keys-link" onClick={() => { history.current.clear(); bump(); }}>forget what I played</button></div>
        </div>
      </section>

      <PadSection pads={pads} onPads={setPads} held={new Set(heldNotes)} onDown={(n, v) => down(n, v, 'mouse')} onUp={(n) => up(n, 'mouse')}
        names={engineId === 'drums' ? (n) => gmVoice(n) ?? undefined : undefined}>
      <Piano low={low} high={high} held={new Set(heldNotes)} scale={scalePcs} tonic={key.tonic} focus={focusPcs}
        onDown={(n) => down(n, 0.8, 'mouse')} onUp={(n) => up(n, 'mouse')} />
      <div className="keys-pianobar">
        <button className="keys-btn ghost" onClick={() => setLow((l) => Math.max(21, l - 12))} aria-label="Octave down">◀ octave</button>
        <span className="keys-dim">{pitchName(low)} to {pitchName(high)}</span>
        <button className="keys-btn ghost" onClick={() => setLow((l) => Math.min(108 - span, l + 12))} aria-label="Octave up">octave ▶</button>
        <select aria-label="Keyboard size" value={span} onChange={(e) => setSpan(Number(e.target.value))}>
          {[25, 37, 49, 61, 73, 88].map((n) => <option key={n} value={n}>{n} keys</option>)}
        </select>
        <InstrumentPicker label="Sound" prefix="eng:" value={engineId ? `eng:${engineId}` : sound} onChange={chooseSound}
          extra={SOUNDS.map((s) => ({ value: s.id as string, label: s.label, kind: 'Built-in sound' }))} />
        {engineId && engineState === 'loading' && <span className="keys-dim" role="status">Loading {instrumentById(engineId)?.name}…</span>}
        {engineId && engineState === 'error' && <span className="keys-warn" role="status">Could not load {instrumentById(engineId)?.name}; back on the built-in sound.</span>}
        {engineId && engineState === 'idle' && !standalone && <TextLink href={`#/instruments/${engineId}`}>Open {instrumentById(engineId)?.name} in Instruments</TextLink>}
        <label className="keys-vol">Volume <input type="range" min={0} max={1} step={0.01} value={volume} onChange={(e) => setVolume(Number(e.target.value))} /></label>
        <button className="keys-btn ghost" onClick={() => { synth.current.allOff(); midiKeys.current.clear(); setHeld(new Map()); }}>All notes off</button>
      </div>
      </PadSection>

      <section className="keys-card keys-prog">
        <div className="keys-progtop">
          <h2>Progression <small className="keys-dim">in {kname}</small></h2>
          <select aria-label="Progression" value={PROGRESSIONS.some((p) => p.id === progText) ? progText : ''} onChange={(e) => { if (e.target.value) setProgText(e.target.value); }}>
            <option value="">Roman numerals…</option>
            {progressions.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.genres.slice(0, 2).join(', ')}</option>)}
          </select>
          <input aria-label="Roman numerals" className="keys-roman" value={PROGRESSIONS.find((p) => p.id === progText)?.romans.join(' ') ?? progText}
            onChange={(e) => setProgText(e.target.value)} spellCheck={false} />
          <label className="keys-check"><input type="checkbox" checked={sevenths} onChange={(e) => setSevenths(e.target.checked)} /> sevenths</label>
          <button className="keys-btn" onClick={() => { synth.current.ensure(); setPlaying((p) => !p); }} disabled={!voiced.length}>{playing ? 'Stop' : 'Play'}</button>
          <label className="keys-vol">{bpm} bpm <input type="range" min={60} max={180} value={bpm} onChange={(e) => setBpm(Number(e.target.value))} /></label>
        </div>
        {prog.error && <p className="keys-warn">{prog.error}</p>}
        <div className="keys-strip">
          {prog.chords.map((c, i) => (
            <button key={i} className={`keys-chordcard${focus === i ? ' focus' : ''}${matches(c.pcs) ? ' match' : ''}${c.diatonic ? '' : ' borrowed'}`} onClick={() => playChord(i)}
              title={`${voiced[i]?.pitches.map((p) => pitchName(p)).join(' ')}${c.diatonic ? '' : ' (borrowed: a note outside the key)'}`}>
              <span className="keys-roman-label">{c.roman}</span>
              <b>{c.symbol}</b>
              <span className="keys-dim keys-small">{voiced[i]?.pitches.map((p) => pitchName(p)).join(' ')}</span>
            </button>
          ))}
        </div>
        <h3 className="keys-dim">Chords of the key <small>({familyOf(key)})</small></h3>
        <div className="keys-strip small">
          {diatonic.map((c) => (
            <button key={c.degree} className={`keys-chordcard small${matches(c.pcs) ? ' match' : ''}`}
              onClick={() => synth.current.chord(voiceLead([c.pcs], { low: 52, high: 76 })[0]!.pitches, 1.2)}>
              <span className="keys-roman-label">{c.roman}</span><b>{c.symbol}</b>
            </button>
          ))}
        </div>
      </section>

      <ProgressionsPanel synth={synth} onKey={(k) => { const pk = parseKey(k); if (pk) { setFollow(false); setKey(pk); } }} />
      <CaptureMount tool="keys" name="Keys" nodes={() => synth.current.outputs} describe={() => ({ source: { id: engineId || sound, name: engineId ? instrumentById(engineId)?.name ?? engineId : `Keys ${sound}` }, key: kname, tempo: bpm })} />
    </div>
  );
}
