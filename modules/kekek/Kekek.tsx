// kekek, the jam keyboard pop: a small keyboard that lights the keys you play (Web MIDI, the computer keys, touch),
// marks the scale ozo fm is playing now (nowKey.ts; your own pick when fm is quiet), plays wawaw quietly through its
// own balab master (jamSound.ts), and names what you hold ("Am7 · in key"). Three looks from the design pass (A is
// the default until the owner picks). Every control is maia-ui's; the colours are ozo's (kekek.css).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PillButton, ScaleKeys, Segmented, Select, Slider, Toggle } from 'maia-ui';
import { useMidiInput } from '../keys/useMidiInput';
import { MidiChip } from '../keys/MidiChip';
import { qwertyNote } from '../keys/qwerty';
import { readHeld } from './chordRead';
import { JAM_SOUNDS, jamAllOff, jamOff, jamOn, jamSettings, jamSound, jamStart, jamVolume, type JamSound } from './jamSound';
import { NOTE_NAMES, SCALE_IDS, SCALE_NAME, nowKey, type ScaleId } from './nowKey';
import { jamRelay, type JamSender } from './airTx';
import { JAM_CURVES, type JamCurve, type JamQuantize } from '../../station-virtual/core/jam';
import './kekek.css';

const SOUND_OPTS = JAM_SOUNDS.map((s) => ({ value: s, label: `wawaw · ${s}` }));
/** One jam sound for local voice and (when on air) the stream strip — they must stay in sync. */
function pickSound(s: JamSound, air: JamSender | null) {
  jamSound(s);
  air?.setOpts({ sound: s });
  void jamStart(); // unlock audio on the gesture that picks a sound
}

export type Look = 'a' | 'b' | 'c';
export const LOOKS: { value: Look; label: string; line: string }[] = [
  { value: 'a', label: 'A · Glow', line: 'readout on top, held keys glow' },
  { value: 'b', label: 'B · Ledger', line: 'scale notes named on the keys, a slim strip under them' },
  { value: 'c', label: 'C · Halo', line: 'keys outside the scale dimmed, the chord large on the left' },
];
const LOOK_KEY = 'ozo.kekek.look', QWERTY_KEY = 'ozo.kekek.qwerty', OCT_KEY = 'ozo.kekek.octave';
const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v === null ? d : (JSON.parse(v) as T); } catch { return d; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };

const FROM_WORDS = { fm: 'from ozo fm', radio: 'from the radio', hand: 'your pick' } as const;
/** Note sources share one set: a note is held while any source holds it. */
type Src = 'midi' | 'qwerty' | 'touch';

function useHeld() {
  const by = useRef(new Map<number, Set<Src>>());
  const [held, setHeld] = useState<ReadonlySet<number>>(new Set());
  const sync = () => setHeld(new Set([...by.current.entries()].filter(([, s]) => s.size).map(([n]) => n)));
  const down = useCallback((n: number, src: Src, vel = 0.8) => {
    const s = by.current.get(n) ?? new Set<Src>();
    if (!s.size) { jamOn(n, vel); jamRelay.get()?.noteOn(n, vel); }
    s.add(src); by.current.set(n, s); sync();
  }, []);
  const up = useCallback((n: number, src: Src) => {
    const s = by.current.get(n);
    if (!s?.delete(src)) return;
    if (!s.size) { jamOff(n); jamRelay.get()?.noteOff(n); }
    sync();
  }, []);
  const clear = useCallback(() => {
    const air = jamRelay.get();
    for (const [n, s] of by.current) if (s.size) air?.noteOff(n);
    by.current.clear(); jamAllOff(); sync();
  }, []);
  return { held, down, up, clear };
}

/** `look` and `demoHeld` fix the look and the held notes (the design pass and screenshots); the pop passes neither. */
export function Body({ look: fixed, demoHeld }: { look?: Look; demoHeld?: readonly number[] } = {}) {
  const key = useSyncExternalStore(nowKey.subscribe, nowKey.get, nowKey.get);
  const [chosen, setLook] = useState<Look>(() => load(LOOK_KEY, 'a'));
  const look = fixed ?? chosen;
  const [qwerty, setQwerty] = useState<boolean>(() => load(QWERTY_KEY, true));
  const [octave, setOctave] = useState<number>(() => load(OCT_KEY, 3));
  const heldKeys = useRef(new Map<string, number>()); // physical key (e.code) to the note it started
  const [vol, setVol] = useState(jamSettings().volume);
  const [sound, setSoundState] = useState<JamSound>(jamSettings().sound);
  const { held: live_, down, up, clear } = useHeld();
  const held = demoHeld ? new Set(demoHeld) : live_;
  // Keep the local picker in sync if On air set the shared sound.
  useSyncExternalStore(jamRelay.subscribe, jamRelay.version, jamRelay.version);
  const airNow = jamRelay.get();
  useEffect(() => {
    const s = airNow?.opts.sound;
    if (s && JAM_SOUNDS.includes(s as JamSound) && s !== sound) {
      setSoundState(s as JamSound);
      jamSound(s as JamSound);
    }
  }, [airNow?.opts.sound, sound]);
  const midi = useMidiInput((ev) => {
    if (ev.kind === 'on') down(ev.note, 'midi', ev.velocity / 127);
    else if (ev.kind === 'off') up(ev.note, 'midi');
    else if (ev.kind === 'all-off') clear();
  }, undefined, { scope: 'kekek' });
  // Ensure MIDI is on when the pop opens (browser may need one gesture).
  useEffect(() => { midi.start(); }, [midi.start]);

  // Computer keys while the pop is open: A..' play from the octave's C, Z and X move the octave. Taken in the capture
  // phase so the page's own single-letter keys (fm's K, the shell's H) step aside while you jam; typing in a field,
  // or any key with a modifier, is left alone.
  useEffect(() => {
    if (!qwerty) return;
    const isTyping = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]');
    // The note each physical key started, so its release ends that note even after Z/X moved the octave or Shift and
    // Caps Lock changed e.key (found by Candle, 6 Dec 2026).
    const started = heldKeys.current;
    const kd = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' || k === 'x') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) setOctave((o) => { const v = Math.max(1, Math.min(6, o + (k === 'z' ? -1 : 1))); save(OCT_KEY, v); return v; }); return; }
      const n = qwertyNote(k, octave);
      if (n === null) return;
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat && !started.has(e.code)) { started.set(e.code, n); down(n, 'qwerty'); }
    };
    const ku = (e: KeyboardEvent) => { const n = started.get(e.code); if (n !== undefined) { started.delete(e.code); e.stopPropagation(); up(n, 'qwerty'); } };
    const blur = () => { started.clear(); clear(); };
    addEventListener('keydown', kd, true); addEventListener('keyup', ku, true); addEventListener('blur', blur);
    return () => { removeEventListener('keydown', kd, true); removeEventListener('keyup', ku, true); removeEventListener('blur', blur); };
  }, [qwerty, octave, down, up, clear]);
  useEffect(() => () => clear(), [clear]);

  const read = readHeld(held, key.pcs);
  const low = (octave + 1) * 12 - 12, high = low + 36; // three octaves: one under the computer keys' octave, two from it
  const live = key.from !== 'hand';
  const readout = (
    <div className="kk-read" role="status" aria-live="polite" aria-label={read.spoken}>
      <span className="kk-chord">{read.label || '—'}</span>
      {read.fit && <span className="kk-fit" data-fit={read.fit}>{read.fit}</span>}
      {read.also.length > 0 && <small className="kk-also">or {read.also.join(', ')}</small>}
    </div>
  );
  const keyLine = (
    <p className="kk-key"><b>{key.name}</b> <small>{FROM_WORDS[key.from]}</small></p>
  );
  return (
    <div className={`kekek kk-${look}`}>
      <div className="kk-row kk-midi"><MidiChip scope="kekek" scopeName="kekek" /></div>
      {!demoHeld && <OnAir />}
      {keyLine}
      {look === 'a' && readout}
      <div className="kk-play">
        {look === 'c' && readout}
        <ScaleKeys label={`Jam keys, ${key.name}`} low={low} high={high} held={held} scale={key.pcs} tonic={key.tonic} chord={read.pcs}
          names={look === 'b' ? 'scale' : 'c'} dimOutside={look === 'c'}
          onDown={(n, v) => down(n, 'touch', v)} onUp={(n) => up(n, 'touch')} />
      </div>
      {look === 'b' && readout}
      <div className="kk-row">
        <PillButton size="sm" onClick={() => setOctave((o) => { const v = Math.max(1, o - 1); save(OCT_KEY, v); return v; })} aria-label="Octave down (Z)">Oct −</PillButton>
        <span className="kk-oct" aria-live="off">C{octave}</span>
        <PillButton size="sm" onClick={() => setOctave((o) => { const v = Math.min(6, o + 1); save(OCT_KEY, v); return v; })} aria-label="Octave up (X)">Oct +</PillButton>
      </div>
      <div className="kk-row">
        {!airNow && (
          <Select
            label="Jam sound"
            layout="bare"
            value={sound}
            options={SOUND_OPTS}
            onChange={(s) => { setSoundState(s); pickSound(s, null); }}
          />
        )}
        <div className="kk-vol"><Slider label="Jam volume" value={vol} min={0} max={1} step={0.01} defaultValue={0.35} display={`${Math.round(vol * 100)}%`}
          onChange={(v) => { setVol(v); jamVolume(v); }} /></div>
      </div>
      <p className="kk-note">Jam is <b>wawaw</b> only (Rubber Pluck, Slow Glass Pad, Brass Lead, Round Bass) — not sasas/ziriz/etc. Pick a sound{airNow ? ' in ON AIR' : ''}, leave Hear myself here on, then play MIDI or tap the keys.</p>
      <details className="kk-more">
        <summary>Key, keys and look</summary>
        <p className="kk-note">{live ? `Scale follows ${key.from === 'fm' ? 'ozo fm' : 'the radio'}. Your pick shows when it stops.` : 'No station key yet — scale is your pick (A minor above). Play MIDI or the keys anytime.'}</p>
        <div className="kk-row">
          <Select label="Your key" layout="bare" value={String(nowKey.hand().tonic)} options={NOTE_NAMES.map((n, i) => ({ value: String(i), label: n }))}
            onChange={(v) => nowKey.setHand({ ...nowKey.hand(), tonic: Number(v) })} />
          <Select<ScaleId> label="Your scale" layout="bare" value={nowKey.hand().scale} options={SCALE_IDS.map((s) => ({ value: s, label: SCALE_NAME[s] }))}
            onChange={(s) => nowKey.setHand({ ...nowKey.hand(), scale: s })} />
        </div>
        <Toggle label="Play with the computer keys" description="A to ' play from C, W E T Y U O P the black keys, Z and X change octave. While on, they take over the page's single-letter keys." checked={qwerty}
          onChange={(on) => { setQwerty(on); save(QWERTY_KEY, on); if (!on) clear(); }} />
        <Segmented<Look> label="Look" value={look} options={LOOKS.map((l) => ({ value: l.value, label: l.label }))} onChange={(l) => { setLook(l); save(LOOK_KEY, l); }} wide />
      </details>
    </div>
  );
}

const QUANT: { value: string; label: string }[] = [{ value: '0', label: 'Off' }, { value: '16', label: '1/16' }, { value: '8', label: '1/8' }];
const CURVE_LABEL: Record<JamCurve, string> = { soft: 'Soft', linear: 'Linear', hard: 'Hard' };

/** Jam on air: only while the stream cockpit is open (it attaches the relay). Off by default each time; lit when on. */
function OnAir() {
  useSyncExternalStore(jamRelay.subscribe, jamRelay.version, jamRelay.version);
  const air = jamRelay.get();
  return air ? <OnAirControls air={air} /> : null;
}
function OnAirControls({ air }: { air: JamSender }) {
  useSyncExternalStore(air.subscribe, air.version, air.version);
  const n = air.reach.of;
  const sound = (air.opts.sound && JAM_SOUNDS.includes(air.opts.sound as JamSound) ? air.opts.sound : jamSettings().sound) as JamSound;
  return (
    <div className="kk-air" data-on={air.armed ? 'true' : 'false'}>
      <div className="kk-row">
        <span className="kk-air-lamp" aria-hidden="true" />
        <Toggle
          label={air.armed ? 'ON AIR' : 'On air'}
          description={air.armed
            ? `Notes go to the stream mix${n ? ` (${n} stream${n === 1 ? '' : 's'})` : ''}. Hear yourself with Hear myself here.`
            : 'Arm to send notes into the live stream’s kekek strip.'}
          checked={air.armed}
          onChange={(on) => { air.arm(on); if (on) { void jamStart(); pickSound(sound, air); } }}
        />
        <PillButton size="sm" onClick={() => air.panic()} title="All notes off on the stream, now">Panic</PillButton>
      </div>
      <div className="kk-row">
        <Toggle
          label="Hear myself here"
          description={air.opts.hear === 'local'
            ? 'Local wawaw now. Stream still gets your notes; Hear it here will not double them.'
            : 'Local voice off — listen through the stream window’s Hear it here (late).'}
          checked={air.opts.hear !== 'stream'}
          onChange={(on) => air.setOpts({ hear: on ? 'local' : 'stream' })}
        />
      </div>
      <div className="kk-row">
        <Toggle
          label="Keys on stream"
          description={air.show
            ? 'Control spotlight on the stream: the keys you play, the scale and the chord, gone ~3 s after the last note.'
            : 'Off — turn on to show the keys overlay on the stream picture while you jam.'}
          checked={air.show}
          onChange={(on) => air.setShow(on)}
        />
      </div>
      <div className="kk-row">
        <Toggle label="Snap to key" description="Notes outside the station's key move to the nearest scale note." checked={air.opts.snap} onChange={(on) => air.setOpts({ snap: on })} />
      </div>
      <div className="kk-row">
        <Segmented label="Quantize" showLabel value={String(air.opts.quantize)} options={QUANT} onChange={(v) => air.setOpts({ quantize: Number(v) as JamQuantize })} />
        <Segmented<JamCurve> label="Velocity" showLabel value={air.opts.curve} options={JAM_CURVES.map((c) => ({ value: c, label: CURVE_LABEL[c] }))} onChange={(c) => air.setOpts({ curve: c })} />
      </div>
      <div className="kk-row">
        <Select
          label="Jam sound"
          layout="bare"
          value={sound}
          options={SOUND_OPTS}
          onChange={(s) => pickSound(s, air)}
        />
      </div>
    </div>
  );
}

/** The folded line: the key and what you hold. */
export function Strip() {
  const key = useSyncExternalStore(nowKey.subscribe, nowKey.get, nowKey.get);
  return <span className="pop-strip">{key.name} · {FROM_WORDS[key.from]}</span>;
}

/** Closing the pop (×): let every note go. */
export function close(): void { jamAllOff(); }
