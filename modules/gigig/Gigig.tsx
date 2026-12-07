// gigig, the chord watch pop: what you hold on the MIDI keyboard, named big ("Dm", "C/E", "Bm7♭5", "D + A"), its
// notes and a small keyboard lighting the held keys; a running guess of the key from the last few seconds ("D minor",
// with how sure), and the engine's key when a page or ozo fm declares one ("pipip: A minor · you match"). It only
// listens: no sound, no computer keys, and it never takes keyboard focus. maia-ui controls (ChordReadout,
// KeyConfidence, ScaleKeys); ozo's colours in gigig.css.
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ChordReadout, KeyConfidence, PillButton, ScaleKeys, confidenceStep, musicText } from 'maia-ui';
import { MidiChip } from '../keys/MidiChip';
import { midiHub } from '../keys/midiHub';
import { useMidiInput } from '../keys/useMidiInput';
import { lastConnect } from './autoOpen';
import { engineSnapshot, subscribeEngines } from './engineKey';
import { KeyWatch, MATCH_WORDS, type KeyGuess, type KeyRef, compareKeys, nameHeld } from './watch';
import './gigig.css';

type Src = 'midi' | 'touch';
const now = () => performance.now() / 1000;

/** The page's one watch, shared by the panel and the folded strip (and kept across hot updates). */
interface Shared { watch: KeyWatch; held: Map<number, Set<Src>>; guess: KeyGuess | null; trail: string[]; subs: Set<() => void>; v: number }
const G = globalThis as unknown as { __ozoGigig?: Shared };
const S: Shared = (G.__ozoGigig ??= { watch: new KeyWatch(), held: new Map(), guess: null, trail: [], subs: new Set(), v: 0 });
const bump = () => { S.v++; for (const f of [...S.subs]) f(); };
const heldNow = () => [...S.held.entries()].filter(([, s]) => s.size).map(([n]) => n);
const reguess = () => { const g = S.watch.estimate(now()); const same = g?.name === S.guess?.name && confidenceStep(g?.confidence ?? 0) === confidenceStep(S.guess?.confidence ?? 0); S.guess = g; return !same; };

function down(n: number, src: Src, vel = 0.8) {
  const s = S.held.get(n) ?? new Set<Src>();
  if (!s.size) S.watch.on(n, now(), vel);
  s.add(src); S.held.set(n, s); reguess(); bump();
}
function up(n: number, src: Src) {
  const s = S.held.get(n); if (!s?.delete(src)) return;
  if (!s.size) S.watch.off(n, now());
  bump();
}
function allOff() { S.held.clear(); S.watch.release(now()); bump(); }
function forget() { S.watch.clear(); S.guess = null; S.trail = []; bump(); }

const useShared = () => useSyncExternalStore((f) => { S.subs.add(f); return () => { S.subs.delete(f); }; }, () => S.v, () => S.v);

/** One MIDI listener per page while gigig is open, and the key re-guessed as notes fade. */
function useListen() {
  useMidiInput((ev) => {
    if (ev.kind === 'on') down(ev.note, 'midi', ev.velocity / 127);
    else if (ev.kind === 'off') up(ev.note, 'midi');
    else if (ev.kind === 'all-off') allOff();
  }, undefined, { scope: 'gigig' });
  useEffect(() => {
    const id = setInterval(() => { if (S.watch.size && reguess()) bump(); }, 700);
    return () => { clearInterval(id); for (const [n, s] of S.held) if (s.delete('midi') && !s.size) S.watch.off(n, now()); bump(); };
  }, []);
}

/** The key to read chords against: the engine's when one plays, else your own once it is at least likely. */
function refKey(engine: KeyRef | undefined, guess: KeyGuess | null): KeyRef | null {
  return engine ?? yourKey(guess);
}
/** Your key once it is at least likely: chords are spelled in it (B♭ in D minor, even while the engine plays B minor). */
const yourKey = (guess: KeyGuess | null): KeyRef | null => (guess && confidenceStep(guess.confidence) >= 2 ? guess : null);
const spellKey = (engine: KeyRef | undefined, guess: KeyGuess | null): KeyRef | null => yourKey(guess) ?? engine ?? null;

export function Body({ demoHeld }: { demoHeld?: readonly number[] } = {}) {
  useShared();
  useListen();
  const engines = useSyncExternalStore(subscribeEngines, engineSnapshot, engineSnapshot);
  const snap = useSyncExternalStore(midiHub().watch, midiHub().get, midiHub().get);
  const held = demoHeld ? [...demoHeld] : heldNow();
  const guess = S.guess;
  const engine = engines[0];
  const ref = refKey(engine, guess);
  const read = nameHeld(held, ref, spellKey(engine, guess));

  // The trail: the last chords you landed on (three or more notes), newest last.
  const lastChord = useRef('');
  useEffect(() => {
    if (read.kind !== 'chord' || read.chord === lastChord.current) return;
    lastChord.current = read.chord;
    S.trail = [...S.trail, read.chord].slice(-8);
  }, [read.kind, read.chord]);

  const range = useMemo(() => {
    let lo = 48, hi = 84;
    for (const n of held) { while (n < lo) lo -= 12; while (n > hi) hi += 12; }
    return { lo, hi };
  }, [held.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const fitLabel = read.fit && ref ? `${read.fit === 'in' ? 'in' : read.fit === 'partly' ? 'partly outside' : 'outside'} ${musicText(ref.name)}` : undefined;
  const opened = lastConnect();
  const midiOff = !snap.settings.on || snap.state !== 'on';
  return (
    <div className="gigig">
      <div className="gg-row gg-top">
        <KeyConfidence label="You're in" name={guess?.name ?? ''} confidence={guess?.confidence ?? 0} />
        <MidiChip scope="gigig" scopeName="gigig" />
      </div>
      {engines.length > 0 && (
        <ul className="gg-engines" aria-label="What the engines play">
          {engines.map((e) => {
            const m = guess && confidenceStep(guess.confidence) >= 1 ? compareKeys(guess, e) : null;
            return (
              <li key={e.source} data-match={m ?? undefined}>
                <span>{e.label}:</span> <b>{musicText(e.name)}</b>
                {m && <small> · {MATCH_WORDS[m]}</small>}
              </li>
            );
          })}
        </ul>
      )}
      <ChordReadout chord={read.chord} notes={read.notes} detail={read.detail} also={read.also} fit={read.fit} fitLabel={fitLabel}
        empty={midiOff ? 'MIDI is off' : 'Play a chord'} />
      <ScaleKeys label="Held keys" low={range.lo} high={range.hi} held={new Set(held)} scale={ref?.pcs ?? []} tonic={ref?.tonic ?? null}
        chord={read.pcs} names="c" onDown={(n) => down(n, 'touch')} onUp={(n) => up(n, 'touch')} />
      {S.trail.length > 0 && (
        <p className="gg-trail" aria-label={`Recent chords: ${S.trail.map(musicText).join(', ')}`}>
          {S.trail.map((c, i) => <span key={i}>{musicText(c)}</span>)}
        </p>
      )}
      <div className="gg-row gg-foot">
        {midiOff && snap.state !== 'unsupported' && <PillButton size="sm" onClick={() => void midiHub().enable()}>Turn on MIDI</PillButton>}
        {(S.watch.size > 0 || S.trail.length > 0) && <PillButton size="sm" onClick={forget}>Start the key fresh</PillButton>}
        <small className="gg-note">
          {opened && Date.now() - opened.at < 60_000 ? `Opened for ${opened.name}. ` : ''}
          Key from the last ~14 s of playing{engine ? `; chords read in ${musicText(engine.name)}` : ''}.
        </small>
      </div>
    </div>
  );
}

/** The folded line: what you hold and your key. */
export function Strip() {
  useShared();
  const engines = useSyncExternalStore(subscribeEngines, engineSnapshot, engineSnapshot);
  const held = heldNow();
  const read = nameHeld(held, refKey(engines[0], S.guess), spellKey(engines[0], S.guess));
  return <span className="pop-strip">{read.chord ? musicText(read.chord) : '—'}{S.guess ? ` · ${musicText(S.guess.name)}` : ''}</span>;
}

/** Closing the pop: let every held note go (the key guess stays for when it opens again). */
export function close(): void { allOff(); }
