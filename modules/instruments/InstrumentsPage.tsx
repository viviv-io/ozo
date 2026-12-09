// ozo's Instruments page (route /instruments): a gallery of every playable engine from the registry, and a player
// for one (#/instruments/<id>): a big keyboard (mouse or touch, the computer keys, MIDI with velocity, the pedal and
// the pitch wheel), the engine's own controls, octave, sustain, volume, a level meter, and a second engine layered
// on top with a balance. Nothing plays until you press something; audio starts (or resumes) on the first gesture.
// Every control is maia-ui's; the keyboard is the Keys module's piano.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ControlGrid, GlassCard, Keycap, LevelMeter, PaneGroup, Param, type ParamDisplay, PillButton, PlayButton, PrimaryButton,
  Segmented, Select, Stepper, TextField, TextLink, Toggle, XYPad,
} from 'maia-ui';
import { type MidiEvent, pitchName, velocityLevel } from 'theory';
import { navigate, useRoute } from '../../src/router';
import { Piano } from '../keys/Piano';
import { qwertyNote } from '../keys/qwerty';
import { CaptureBar } from '../capture/CaptureBar';
import { changedParams } from '../capture/describe';
import { useCapture } from '../capture/useCapture';
import { formatValue } from '../synths/SynthDemo';
import { type ParamSpec, fromUnit, toUnit } from '../synths/engine/types';
import { InstrumentHost } from './host';
import { analyserLevel, sumLevels } from './levels';
import { mapMidi } from './midi';
import { PhrasePlayer } from './phrase';
import { type InstrumentPrefs, loadPrefs, savePrefs } from './prefs';
import { INSTRUMENTS, type InstrumentDef, getEngine, instrumentById, presetLabel } from './registry';
import { Scope } from './Scope';
import { KnobMenu, engineCardProps } from '../controls/menus';
import { EngineIcon } from '../../src/brand/engine-icons/EngineIcon';
import { MidiChip } from '../keys/MidiChip';
import { useMidiChoice } from './useMidiChoice';
import { InstrumentPicker } from './InstrumentPicker';
import { PadSection } from '../pads/PadSection';
import { FullscreenStage, PAD_KEYS_4X4, padKeyIndex } from 'maia-ui';
import { gmVoice } from '../synths/drums/gm';
import type { Playable } from './types';
import { SpacePanel } from '../space/SpacePanel';
import { ModPanel } from './ModPanel';
import { ModRunner } from './modulate';
import '../keys/keys.css';
import './instruments.css';

const NONE = new Set<number>();
/** Keys the computer keyboard should leave alone: typing in a field, turning a dial, moving the pad. */
const TYPING = 'input, select, textarea, [role="slider"], [role="combobox"], [role="listbox"], [contenteditable]';

/** Engine and preset currently chosen on a card or the player, remembered per machine. */
function usePrefs(): [InstrumentPrefs, (f: (p: InstrumentPrefs) => InstrumentPrefs) => void] {
  const [prefs, setPrefs] = useState(loadPrefs);
  const update = useCallback((f: (p: InstrumentPrefs) => InstrumentPrefs) => setPrefs((p) => { const n = f(p); savePrefs(n); return n; }), []);
  return [prefs, update];
}

/** Loads a registry engine (cached) and applies the preset remembered for it. */
function useEngine(id: string, preset: string | undefined): Playable | null {
  const [engine, setEngine] = useState<Playable | null>(null);
  useEffect(() => {
    let live = true;
    setEngine(null);
    if (!id) return;
    getEngine(id).then((e) => {
      if (!live) return;
      if (preset && e.presets.some((p) => p.name === preset)) e.loadPreset(preset);
      setEngine(e);
    }, (err: unknown) => console.error('instruments: could not load', id, err));
    return () => { live = false; };
    // the preset is applied when the engine arrives; later changes go through choosePreset
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return engine;
}

/** Meter readings for the engines playing now, ten times a second. */
function useLevel(engines: readonly (Playable | null)[]): { rms: number; peak: number } {
  const [level, setLevel] = useState({ rms: 0, peak: 0 });
  const list = useRef(engines);
  list.current = engines;
  useEffect(() => {
    const id = setInterval(() => {
      const as = list.current.map((e) => e?.analyser).filter((a): a is AnalyserNode => !!a);
      setLevel(as.length ? sumLevels(as.map(analyserLevel)) : { rms: 0, peak: 0 });
    }, 100);
    return () => clearInterval(id);
  }, []);
  return level;
}

// ---------------------------------------------------------------------------------------------------------------
// Gallery

function Card({ def, prefs, setPrefs, previewing, onPreview }: {
  def: InstrumentDef; prefs: InstrumentPrefs; setPrefs: (f: (p: InstrumentPrefs) => InstrumentPrefs) => void;
  previewing: boolean; onPreview: (def: InstrumentDef) => void;
}) {
  const preset = prefs.presets[def.id] ?? def.featured[0]!;
  const engine = useRef<Playable | null>(null);
  const [, setLoaded] = useState(false);
  useEffect(() => { void getEngine(def.id).then((e) => { engine.current = e; setLoaded(true); }); }, [def.id]);
  const choose = (name: string) => {
    setPrefs((p) => ({ ...p, presets: { ...p.presets, [def.id]: name } }));
    void getEngine(def.id).then((e) => e.loadPreset(name));
  };
  const label = (name: string) => (engine.current ? presetLabel(engine.current, name) : name.replace(/_/g, ' '));
  const cardRef = useRef<HTMLDivElement>(null);
  return (
    <div style={{ display: 'contents' }} {...engineCardProps(def, () => onPreview(def))}>
    <GlassCard variant="panel" className="ins-card">
      <div className="ins-card-in" ref={cardRef}>
      <header className="ins-card-head">
        <EngineIcon engine={def.name} size={52} interactive focusRoot={cardRef} className="ins-card-icon" />
        <div className="ins-card-title">
          <h2 id={`ins-${def.id}`}>{def.name}</h2>
          <span className="ins-sub">{def.subtitle}</span>
        </div>
        <PlayButton small playing={previewing} stopKind="stop" onClick={() => onPreview(def)}
          label={{ play: `Play a preview of ${def.name}`, stop: `Stop the ${def.name} preview` }} />
      </header>
      <p className="ins-kind">{def.kind}</p>
      <Scope sources={() => [engine.current?.analyser ?? null]} live={previewing} height={56} label={`${def.name} output`} id="card" readout={false} />
      <div className="ins-presets" role="group" aria-label={`${def.name} presets`}>
        {def.featured.map((name) => (
          <PillButton key={name} size="sm" pressed={preset === name} onClick={() => choose(name)}>{label(name)}</PillButton>
        ))}
      </div>
      <div className="ins-card-foot">
        <PrimaryButton size="sm" onClick={() => navigate(`/instruments/${def.id}`)} aria-describedby={`ins-${def.id}`}>Play {def.name}</PrimaryButton>
      </div>
      </div>
    </GlassCard>
    </div>
  );
}

function Gallery({ prefs, setPrefs }: { prefs: InstrumentPrefs; setPrefs: (f: (p: InstrumentPrefs) => InstrumentPrefs) => void }) {
  const player = useRef(new PhrasePlayer()).current;
  const [previewing, setPreviewing] = useState('');
  useEffect(() => () => player.stop(), [player]);
  const preview = (def: InstrumentDef) => {
    if (previewing === def.id) { player.stop(); return; }
    setPreviewing(def.id);
    void getEngine(def.id).then((e) => {
      const want = prefs.presets[def.id];
      if (want && e.presets.some((p) => p.name === want)) e.loadPreset(want);
      e.setVolume(prefs.volume);
      player.play(e, def.phrase, () => setPreviewing((cur) => (cur === def.id ? '' : cur)));
    });
  };
  return (
    <div className="ins">
      <header className="ins-top">
        <div>
          <h1>Instruments</h1>
          <p className="ins-line">Every synth in ozo, made from scratch. Press play for a short phrase, pick a preset, then open one to play it with your keys, computer keyboard or MIDI controller.</p>
        </div>
        <span className="keys-badge" title="No model: plain script">runs on script</span>
      </header>
      <div className="ins-grid">
        {INSTRUMENTS.map((def) => (
          <Card key={def.id} def={def} prefs={prefs} setPrefs={setPrefs} previewing={previewing === def.id} onPreview={preview} />
        ))}
      </div>
      <p className="ins-dim ins-small">Last played: {instrumentById(prefs.engine)?.name ?? 'none yet'}. <TextLink href="#/keys">Keys</TextLink> can play these too: pick one under Sound.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Player

function Control({ spec, value, onChange }: { spec: ParamSpec; value: number; onChange: (v: number) => void }) {
  if (spec.options) {
    return <Select label={spec.label} layout="stack" value={String(value)} options={spec.options.map((label, i) => ({ value: String(i), label }))}
      onChange={(v) => onChange(Number(v))} />;
  }
  if (spec.curve === 'log') {
    return <Param label={spec.label} min={0} max={1} step={0.001} value={toUnit(spec, value)} defaultValue={toUnit(spec, spec.default)}
      format={(u) => formatValue(spec, fromUnit(spec, u))} onChange={(u) => onChange(fromUnit(spec, u))} />;
  }
  return <Param label={spec.label} min={spec.min} max={spec.max} step={spec.step} value={value} defaultValue={spec.default}
    format={(v) => formatValue(spec, v)} onChange={onChange} />;
}

const readValues = (e: Playable) => Object.fromEntries(e.params.map((p) => [p.id, e.getParam(p.id)]));

/** The engine's own controls, grouped as its params say. `rev` changes when a preset loads. */
function Controls({ engine, display, rev, hide, onUser }: { engine: Playable; display: ParamDisplay; rev: number; hide?: (id: string) => boolean; onUser?: (id: string, v: number) => void }) {
  const [values, setValues] = useState(() => readValues(engine));
  // Read during render, in the same turn a preset lands, so a running LFO cannot show its swung value as the knob.
  const seen = useRef({ engine, rev });
  if (seen.current.engine !== engine || seen.current.rev !== rev) {
    seen.current = { engine, rev };
    setValues(readValues(engine));
  }
  const groups = useMemo(() => {
    const m = new Map<string, ParamSpec[]>();
    for (const p of engine.params) if (!hide?.(p.id)) m.set(p.group, [...(m.get(p.group) ?? []), p]);
    return [...m];
  }, [engine, hide]);
  const set = (id: string, v: number) => {
    engine.setParam(id, v);
    const next = engine.getParam(id);
    onUser?.(id, next);
    setValues((s) => ({ ...s, [id]: next }));
  };
  return (
    <div className="syn-groups">
      {groups.map(([group, specs]) => (
        <PaneGroup key={group} title={group}>
          <ControlGrid display={display} columns={2} toggle={false}>
            {specs.map((s) => <KnobMenu key={s.id} engine={engine.id} spec={s} value={values[s.id] ?? s.default} onChange={(v) => set(s.id, v)}><Control spec={s} value={values[s.id] ?? s.default} onChange={(v) => set(s.id, v)} /></KnobMenu>)}
          </ControlGrid>
        </PaneGroup>
      ))}
    </div>
  );
}

/** vovov's own panel: the syllables each note sings and the vowel pad. */
function VoxPanel({ engine, rev }: { engine: Playable; rev: number }) {
  type Vox = Playable & { syllableList: readonly string[]; setSyllables(t: string): string | null; setPad(F: number[]): void };
  const vox = engine as Vox;
  const [mod, setMod] = useState<typeof import('../vox/vowelSpace') | null>(null);
  useEffect(() => { void import('../vox/vowelSpace').then(setMod); }, []);
  const [syl, setSyl] = useState(() => vox.syllableList.join(' '));
  const [msg, setMsg] = useState({ text: '', error: false });
  const [pad, setPad] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => { setSyl(vox.syllableList.join(' ')); setPad(null); setMsg({ text: '', error: false }); }, [vox, rev]);
  const change = (t: string) => {
    setSyl(t);
    const err = vox.setSyllables(t);
    setMsg(err ? { text: err, error: true } : { text: `sings ${vox.syllableList.join('  ')}`, error: false });
    if (!err) setPad(null);
  };
  if (!mod) return null;
  const thumb = pad ?? { x: 0.75, y: 0.8 };
  return (
    <div className="ins-panel">
      <PaneGroup title="Syllables">
        <TextField label="Syllables" value={syl} onChange={change} placeholder="yeah  oh:ah>ee  n:ah:m" />
        <p className="ins-dim ins-small" role="status" data-error={msg.error ? '' : undefined}>{msg.text || 'Spaces separate syllables; each note sings the next one.'}</p>
      </PaneGroup>
      <PaneGroup title="Vowel pad">
        <XYPad label="Vowel" x={thumb.x} y={thumb.y} marks={mod.VOWEL_MARKS} onChange={(x, y) => { setPad({ x, y }); vox.setPad(mod.padFormants(x, y)); }}
          display={`F1 ${Math.round(mod.padF1(thumb.y))} Hz, F2 ${Math.round(mod.padF2(thumb.x))} Hz`} xAxis={['front', 'back']} yAxis={['open', 'close']} />
      </PaneGroup>
    </div>
  );
}

/** humuh's own panel: its two drawable spectra (the additive module's SpectrumEditor, on maia-ui's BarDraw). */
function AdditivePanel({ engine, rev }: { engine: Playable; rev: number }) {
  const [Editor, setEditor] = useState<typeof import('../synths/additive/SpectrumEditor')['SpectrumEditor'] | null>(null);
  useEffect(() => { void import('../synths/additive/SpectrumEditor').then((m) => setEditor(() => m.SpectrumEditor)); }, []);
  const values = useMemo(() => readValues(engine), [engine, rev]);
  if (!Editor) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return <div className="ins-panel"><Editor engine={engine as any} values={values} /></div>;
}

/** lupul's own panel: the Pool browser, zones and kits (the sampler module's). */
function SamplerPanel({ engine, rev, onParams }: { engine: Playable; rev: number; onParams: () => void }) {
  const [Panel, setPanel] = useState<typeof import('../synths/sampler/SamplerPanel')['SamplerPanel'] | null>(null);
  useEffect(() => { void import('../synths/sampler/SamplerPanel').then((m) => setPanel(() => m.SamplerPanel)); }, []);
  const values = useMemo(() => readValues(engine), [engine, rev]);
  if (!Panel) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return <div className="ins-panel"><Panel engine={engine as any} values={values} onKitParams={onParams} /></div>;
}

/** robor's, sasas's and dusud's own bars (talker, mic, freeze; the bed's start), loaded with their engines' modules. */
function BarPanel({ kind, engine, rev }: { kind: 'vocoder' | 'texture' | 'granular' | 'catcher' | 'nature'; engine: Playable; rev: number }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [Bar, setBar] = useState<((p: any) => React.ReactElement | null) | null>(null);
  useEffect(() => {
    if (kind === 'vocoder') void import('../synths/vocoder/VocoderBar').then((m) => setBar(() => m.VocoderBar));
    else if (kind === 'granular') void import('../synths/granular/GranularPanel').then((m) => setBar(() => m.GranularPanel));
    else if (kind === 'catcher') void import('../synths/catcher/CatcherPanel').then((m) => setBar(() => m.CatcherPanel));
    else if (kind === 'nature') void import('../synths/nature/NatureBar').then((m) => setBar(() => m.NatureBar));
    else void import('../synths/texture/TextureBar').then((m) => setBar(() => m.TextureBar));
  }, [kind]);
  const values = useMemo(() => readValues(engine), [engine, rev]);
  if (!Bar) return null;
  return <div className="ins-panel"><Bar engine={engine} values={values} /></div>;
}

/** pipip's own panel: the tracker tunes, played on the same crush and volume as the keys. */
function ChipPanel({ engine, volume }: { engine: Playable; volume: number }) {
  type Tunes = { songs: readonly { name: string; chip: string; about?: string }[]; player: { play(s: unknown): Promise<void>; stop(): void; setCrush(b: number, r: number): void; setVolume(v: number): void; analyser: AnalyserNode | null } };
  const [t, setT] = useState<Tunes | null>(null);
  const [pick, setPick] = useState('');
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    let live = true;
    let player: Tunes['player'] | null = null;
    void Promise.all([import('../synths/chip/tunes'), import('../synths/chip/player'), import('../synths/chip-keys/params')]).then(([tunes, pl]) => {
      if (!live) return;
      player = new pl.ChipPlayer();
      setT({ songs: tunes.TUNES, player });
      setPick(tunes.TUNES[0]?.name ?? '');
    });
    return () => { live = false; player?.stop(); };
  }, []);
  const crush = useCallback(async () => {
    if (!t) return;
    const { BITS, RATES } = await import('../synths/chip-keys/params');
    t.player.setCrush(BITS[engine.getParam('crush.bits')] ?? -1, RATES[engine.getParam('crush.rate')] ?? -1);
  }, [t, engine]);
  useEffect(() => { t?.player.setVolume(volume * 0.8); }, [t, volume]);
  if (!t) return null;
  const song = t.songs.find((s) => s.name === pick) ?? t.songs[0]!;
  const toggle = async () => {
    if (playing) { t.player.stop(); setPlaying(false); return; }
    await crush();
    await t.player.play(song);
    setPlaying(true);
  };
  return (
    <div className="ins-panel">
      <PaneGroup title="Tunes">
        <div className="ins-row">
          <PlayButton playing={playing} stopKind="stop" onClick={() => void toggle()} label={{ play: `Play the tune ${song.name}`, stop: 'Stop the tune' }} />
          <Select label="Tune" layout="stack" value={song.name} options={t.songs.map((s) => ({ value: s.name, label: s.name }))}
            onChange={(name) => { setPick(name); if (playing) { const s = t.songs.find((x) => x.name === name); if (s) void crush().then(() => t.player.play(s)); } }} />
        </div>
        <p className="ins-dim ins-small">{song.about} Play along on the keys; the tune follows the Bit depth and Sample rate controls when it starts.</p>
      </PaneGroup>
    </div>
  );
}

function Player({ id, prefs, setPrefs }: { id: string; prefs: InstrumentPrefs; setPrefs: (f: (p: InstrumentPrefs) => InstrumentPrefs) => void }) {
  const def = instrumentById(id)!;
  const layerDef = prefs.layer && prefs.layer !== id ? instrumentById(prefs.layer) : undefined;
  const engine = useEngine(id, prefs.presets[id] ?? def.featured[0]);
  const layer = useEngine(layerDef?.id ?? '', layerDef ? prefs.presets[layerDef.id] ?? layerDef.featured[0] : undefined);
  const host = useRef(new InstrumentHost()).current;
  const modRef = useRef<ModRunner | null>(null);
  const [held, setHeld] = useState<ReadonlySet<number>>(new Set());
  const [display, setDisplay] = useState<ParamDisplay>('dial');
  const [rev, setRev] = useState(0);
  const [layerRev, setLayerRev] = useState(0);
  const [announce, setAnnounce] = useState('');
  const [full, setFull] = useState(false);
  const octave = prefs.octaves[id] ?? def.octave;
  const low = Math.max(21, octave * 12);
  const level = useLevel([engine, layer]);
  const refresh = () => setHeld(new Set(host.notes));
  const padKeysOn = prefs.pads.keys && !prefs.pads.collapsed;
  const setPads = (f: (p: InstrumentPrefs['pads']) => InstrumentPrefs['pads']) => setPrefs((p) => ({ ...p, pads: f(p.pads) }));
  const padNames = id === 'drums' ? (n: number) => gmVoice(n) ?? undefined : undefined;

  // Remember the engine; route notes into it (and the layer). Switching releases notes on whatever leaves.
  useEffect(() => { setPrefs((p) => (p.engine === id ? p : { ...p, engine: id })); }, [id, setPrefs]);
  useEffect(() => {
    host.setEngines([engine, layer].filter((e): e is Playable => !!e));
    host.setVolume(prefs.volume);
    host.setBalance(prefs.balance);
    refresh();
    if (engine) setAnnounce(`${def.name} ready${layer && layerDef ? `, layered with ${layerDef.name}` : ''}.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, layer]);
  useEffect(() => { host.setVolume(prefs.volume); }, [host, prefs.volume]);
  useEffect(() => { host.setBalance(prefs.balance); }, [host, prefs.balance]);
  useEffect(() => { host.sustain(prefs.sustain); refresh(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [prefs.sustain]);
  const sustainSwitch = (on: boolean) => { cap.raw([0xb0, 64, on ? 127 : 0]); setPrefs((p) => ({ ...p, sustain: on })); };
  useEffect(() => () => host.dispose(), [host]);

  const down = useCallback((note: number, vel = 0.8) => { host.noteOn(note, vel); refresh(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [host]);
  const up = useCallback((note: number) => { host.noteOff(note); refresh(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [host]);

  const cap = useCapture({
    sources: [engine, layer],
    describe: () => ({
      source: { id: layerDef ? `${id}+${layerDef.id}` : id, name: layerDef ? `${def.name} + ${layerDef.name}` : def.name },
      preset: curPreset(def) + (layerDef ? ` + ${curPreset(layerDef)}` : ''),
      changed: engine ? changedParams(engine, curPreset(def)) : {},
    }),
  });
  // Notes from the computer keys and the on-screen piano go into the capture's MIDI; a device's bytes go in raw.
  const keyDown = useCallback((n: number, vel = 0.8) => { cap.note(true, n, vel); down(n, vel); }, [cap.note, down]);
  const keyUp = useCallback((n: number) => { cap.note(false, n); up(n); }, [cap.note, up]);

  const midi = useMidiChoice(useCallback((ev: MidiEvent) => {
    if (ev.kind === 'on') down(ev.note, velocityLevel(ev.velocity));
    else if (ev.kind === 'off') up(ev.note);
    else if (ev.kind === 'sustain') { host.sustain(ev.down); refresh(); }
    else { host.panic(); refresh(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [down, up, host]), useCallback((data: Uint8Array) => {
    cap.raw(data);
    const ev = mapMidi(data);
    if (ev?.kind === 'bend') host.pitchBend(ev.semis);
    else if (ev?.kind === 'wheel') modRef.current?.setWheel(ev.value);
  }, [host, cap.raw]), `instruments:${id}`);

  // Computer keys; Z and X move the octave. The first key or click anywhere starts (or resumes) audio, silently.
  useEffect(() => {
    const wake = () => { engine?.start(); layer?.start(); };
    const kd = (e: KeyboardEvent) => {
      wake();
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || (e.target instanceof Element && e.target.closest(TYPING))) return;
      if (padKeysOn && padKeyIndex(PAD_KEYS_4X4, e.key) >= 0) return; // the pads own these keys while their map is on
      if (e.key === 'z' || e.key === 'x') {
        const o = Math.min(7, Math.max(1, octave + (e.key === 'z' ? -1 : 1)));
        setPrefs((p) => ({ ...p, octaves: { ...p.octaves, [id]: o } }));
        return;
      }
      const n = qwertyNote(e.key, octave);
      if (n !== null) { e.preventDefault(); keyDown(n); }
    };
    const ku = (e: KeyboardEvent) => { if (padKeysOn && padKeyIndex(PAD_KEYS_4X4, e.key) >= 0) return; const n = qwertyNote(e.key, octave); if (n !== null) keyUp(n); };
    addEventListener('pointerdown', wake);
    addEventListener('keydown', kd); addEventListener('keyup', ku);
    return () => { removeEventListener('pointerdown', wake); removeEventListener('keydown', kd); removeEventListener('keyup', ku); };
  }, [engine, layer, octave, id, keyDown, keyUp, setPrefs, padKeysOn]);

  // Leaving the tab: let go of every key, so nothing hangs while the page can't hear key-ups.
  useEffect(() => {
    const f = () => { if (document.hidden) { host.panic(); refresh(); } };
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host]);

  const choosePreset = (which: 'main' | 'layer', name: string) => {
    const e = which === 'main' ? engine : layer;
    const d = which === 'main' ? def : layerDef;
    if (!e || !d) return;
    e.loadPreset(name);
    setPrefs((p) => ({ ...p, presets: { ...p.presets, [d.id]: name } }));
    if (which === 'main') setRev((r) => r + 1); else setLayerRev((r) => r + 1);
    setAnnounce(`${d.name}: ${presetLabel(e, name)}.`);
  };
  const presetOptions = (e: Playable | null) => (e ? e.presets.map((p) => ({ value: p.name, label: presetLabel(e, p.name) })) : []);
  const curPreset = (d: InstrumentDef | undefined) => (d ? prefs.presets[d.id] ?? d.featured[0]! : '');

  return (
    <div className="ins">
      <header className="ins-top">
        <div>
          <p className="ins-dim ins-small"><TextLink href="#/instruments">Instruments</TextLink> / {def.subtitle}</p>
          <MidiChip scope={`instruments:${id}`} scopeName={def.name} className="ins-midi" />
          <h1 className="ins-title"><EngineIcon engine={def.name} size={72} interactive className="ins-head-icon" />{def.name}</h1>
          <p className="ins-line">{def.about}</p>
        </div>
        <div className="ins-meter">
          <LevelMeter label="Output level" level={level.rms} peak={level.peak} />
          <Scope sources={() => [engine?.analyser ?? null, layer?.analyser ?? null]} live={!!engine} height={170} label="Output" id="instrument" />
        </div>
      </header>
      <p className="ins-sr" role="status" aria-live="polite">{announce}</p>

      <div className="ins-bar">
        <InstrumentPicker value={id} onChange={(v) => navigate(`/instruments/${v}`)} />
        <Select label={layerDef ? `${def.name} preset` : 'Preset'} layout="stack" wide value={curPreset(def)} options={presetOptions(engine)} onChange={(v) => choosePreset('main', v)}
          disabled={!engine} />
        <Select label="Layer" layout="stack" value={layerDef?.id ?? ''} onChange={(v) => setPrefs((p) => ({ ...p, layer: v }))}
          options={[{ value: '', label: 'None' }, ...INSTRUMENTS.filter((i) => i.id !== id).map((i) => ({ value: i.id, label: i.name }))]} />
        {layerDef && (
          <>
            <Select label={`${layerDef.name} preset`} layout="stack" wide value={curPreset(layerDef)} options={presetOptions(layer)} onChange={(v) => choosePreset('layer', v)} disabled={!layer} />
            <div className="ins-knob">
              <Param variant="slider" label="Balance" min={-1} max={1} step={0.01} value={prefs.balance} defaultValue={0}
                format={(b) => (Math.abs(b) < 0.01 ? 'even' : b < 0 ? `${def.name} ${Math.round(-b * 100)}%` : `${layerDef.name} ${Math.round(b * 100)}%`)}
                onChange={(b) => setPrefs((p) => ({ ...p, balance: b }))} />
            </div>
          </>
        )}
        <div className="ins-knob">
          <Param variant="slider" label="Volume" min={0} max={1} step={0.01} value={prefs.volume} defaultValue={0.7}
            format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setPrefs((p) => ({ ...p, volume: v }))} />
        </div>
      </div>

      {engine && def.panel === 'vox' && <VoxPanel engine={engine} rev={rev} />}
      {engine && def.panel === 'chip' && <ChipPanel engine={engine} volume={prefs.volume} />}
      {engine && def.panel === 'additive' && <AdditivePanel engine={engine} rev={rev} />}
      {engine && (def.panel === 'vocoder' || def.panel === 'texture' || def.panel === 'granular' || def.panel === 'catcher' || def.panel === 'nature') && <BarPanel kind={def.panel} engine={engine} rev={rev} />}
      {engine && def.panel === 'sampler' && <SamplerPanel engine={engine} rev={rev} onParams={() => setRev((r) => r + 1)} />}
      {layer && layerDef?.panel === 'vox' && <VoxPanel engine={layer} rev={layerRev} />}
      {engine && (
        <div className="ins-stage">
          <SpacePanel engine={engine} id={id} name={def.name} bpm={def.phrase.bpm} />
          <ModPanel engine={engine} engineId={id} rev={rev} modRef={modRef} />
        </div>
      )}
      {layer && layerDef && <SpacePanel engine={layer} id={layerDef.id} name={layerDef.name} bpm={def.phrase.bpm} />}

      <section aria-label="Keyboard" className="ins-keys">
        <PadSection pads={prefs.pads} onPads={setPads} held={held} onDown={keyDown} onUp={keyUp} names={padNames}>
        {full ? <p className="ins-dim ins-small" role="status">The keyboard is full screen.</p> : <Piano low={low} high={low + 48} held={held} scale={NONE} tonic={null} focus={NONE} onDown={(n) => keyDown(n)} onUp={keyUp} />}
        <div className="ins-row ins-keybar">
          <Stepper label="Octave" value={octave} min={1} max={7} onChange={(o) => setPrefs((p) => ({ ...p, octaves: { ...p.octaves, [id]: o } }))} />
          <span className="ins-dim">{pitchName(low)} to {pitchName(low + 48)}</span>
          <div className="ins-toggle"><Toggle label="Sustain" description="Holds notes after you let go, like a pedal" checked={prefs.sustain} onChange={sustainSwitch} /></div>
          <PillButton size="sm" onClick={() => { host.panic(); refresh(); }}>All notes off</PillButton>
          <PillButton size="sm" onClick={() => setFull(true)}>Full screen</PillButton>
        </div>
        <p className="ins-dim ins-small">
          <Keycap>A</Keycap> to <Keycap>'</Keycap> play from C{octave} (<Keycap>W</Keycap> <Keycap>E</Keycap> <Keycap>T</Keycap> <Keycap>Y</Keycap> <Keycap>U</Keycap> the black keys),
          {' '}<Keycap>Z</Keycap> and <Keycap>X</Keycap> change octave. MIDI: velocity, the sustain pedal, the pitch wheel (±2 semitones) and the mod wheel. Input only: nothing is sent to your synths.
        </p>
        </PadSection>
      </section>

      <FullscreenStage active={full} onExit={() => { setFull(false); host.panic(); refresh(); }} label={`${def.name} keyboard`}
        controls={(
          <>
            <Select label={layerDef ? `${def.name} preset` : 'Preset'} layout="stack" value={curPreset(def)} options={presetOptions(engine)} onChange={(v) => choosePreset('main', v)} disabled={!engine} />
            <Stepper label="Octave" value={octave} min={1} max={7} onChange={(o) => setPrefs((p) => ({ ...p, octaves: { ...p.octaves, [id]: o } }))} />
            <div className="ins-knob"><Param variant="slider" label="Volume" min={0} max={1} step={0.01} value={prefs.volume} defaultValue={0.7} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => setPrefs((p) => ({ ...p, volume: v }))} /></div>
            <Toggle label="Sustain" checked={prefs.sustain} onChange={sustainSwitch} />
            <PillButton size="sm" onClick={() => { host.panic(); refresh(); }}>All notes off</PillButton>
          </>
        )}>
        <Piano low={low} high={low + 48} held={held} scale={NONE} tonic={null} focus={NONE} onDown={(n) => keyDown(n)} onUp={keyUp} />
      </FullscreenStage>

      <CaptureBar cap={cap} />

      <div className="ins-controls-head">
        <h2>{def.name} controls</h2>
        <Segmented label="Control style" value={display} onChange={setDisplay} options={[{ value: 'dial', label: 'Dials' }, { value: 'slider', label: 'Sliders' }]} />
      </div>
      {engine ? <Controls engine={engine} display={display} rev={rev} hide={def.hide} onUser={(pid, v) => modRef.current?.rebase(pid, v)} /> : <p className="ins-dim" role="status">Loading {def.name}…</p>}
      {layer && layerDef && (
        <>
          <h2 className="ins-controls-head">{layerDef.name} controls (layer)</h2>
          <Controls engine={layer} display={display} rev={layerRev} hide={layerDef.hide} />
        </>
      )}
    </div>
  );
}

export default function InstrumentsPage() {
  const { sub } = useRoute();
  const [prefs, setPrefs] = usePrefs();
  const id = sub.replace(/^\//, '').split('/')[0] ?? '';
  if (id && instrumentById(id)) return <Player key={id} id={id} prefs={prefs} setPrefs={setPrefs} />;
  return <Gallery prefs={prefs} setPrefs={setPrefs} />;
}
