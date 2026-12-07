// Progressions: browse the progression library by mood and key, hear it as a band (chords, bass, melody, arp), re-roll
// the melody, and take any part away as a MIDI file (drag it into Live, or download it). The parts come from the theory
// engine's clip library (theory/src/cliplib.ts), the same code that writes the project's MIDI folder and the Live
// template, so what plays here is what lands in Live. Runs on script (no model), no network. MIDI out is not sent anywhere.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CLIP_LIBRARY, type ClipLibEntry, type ClipPart, type Note, PROGRESSIONS, clipSet, entrySeed, findProgressions, keyLabel, parseKey,
  progressionById, romansLabel, writeMidi,
} from 'theory';
import type { KeysSynth, SoundId } from './synth';

/** What each control runs on (AGENTS.md, "Say what needs AI"). */
export const PROGRESSION_SETTINGS = [
  { id: 'progressions', label: 'Progression library, filtered by mood and key', runs_on: 'script', model: null },
  { id: 'audition', label: 'Play the parts together (Web Audio)', runs_on: 'script', model: null },
  { id: 'reroll', label: 'Re-roll the melody (seeded)', runs_on: 'script', model: null },
  { id: 'midi-file', label: 'Drag to Live or download a part as MIDI', runs_on: 'script', model: null },
] as const;

/** Keys offered in the key filter: the project's keys first (house rules: B harmonic minor is the favourite). */
export const PROGRESSION_KEYS = ['B harmonic minor', 'B minor', 'B melodic minor', 'F# phrygian', 'F# minor', 'E minor', 'E dorian', 'D minor', 'C# lydian'];
const MOODS = ['dark', 'hypnotic', 'emotional', 'tense', 'dreamy', 'dramatic', 'moody'];
const BPM_DEFAULT = 140;

interface Pick { key: string; progression: string; sevenths: boolean; title: string; words: string[]; feel?: string; seed: number }

const pickOfEntry = (e: ClipLibEntry, i: number): Pick => ({
  key: e.key, progression: e.progression, sevenths: !!e.sevenths, title: `${keyLabel(e.key)} · ${romansLabel(progressionById(e.progression)!.romans)}`,
  words: [e.mood, ...e.tags], feel: e.feel, seed: entrySeed(i),
});

/** The list for a mood and key: the curated picks in their own keys, or the whole library in one key. */
export function progressionPicks(mood: string, key: string): Pick[] {
  const moodHit = (words: string[]) => !mood || words.some((w) => w.toLowerCase().includes(mood) || mood.includes(w.toLowerCase()));
  if (!key) return CLIP_LIBRARY.map(pickOfEntry).filter((p) => moodHit(p.words));
  const k = parseKey(key);
  if (!k) return [];
  return findProgressions({ key: k }).filter((p) => moodHit([...p.moods, ...p.genres])).map((p, i) => {
    const cur = CLIP_LIBRARY.findIndex((e) => e.progression === p.id && e.key === key);
    return {
      key, progression: p.id, sevenths: cur >= 0 ? !!CLIP_LIBRARY[cur]!.sevenths : false, title: `${keyLabel(key)} · ${romansLabel(p.romans)}`,
      words: p.moods, feel: cur >= 0 ? CLIP_LIBRARY[cur]!.feel : `${p.name}: ${p.genres.slice(0, 3).join(', ')}`, seed: cur >= 0 ? entrySeed(cur) : 7 + i,
    };
  });
}

type ChordsMode = 'off' | 'block' | 'stabs';
type BassMode = 'off' | 'halftime' | 'rolling';
type MelodyMode = 'off' | 'sparse' | 'busy';
interface Mix { chords: ChordsMode; bass: BassMode; melody: MelodyMode; arp: boolean }

/** The parts that sound for a mix, with the sound and level each plays in. */
function activeParts(mix: Mix): { part: ClipPart; sound: SoundId; gain: number }[] {
  const out: { part: ClipPart; sound: SoundId; gain: number }[] = [];
  if (mix.chords !== 'off') out.push({ part: mix.chords === 'block' ? 'chords block' : 'chords stabs', sound: mix.chords === 'block' ? 'warm' : 'keys', gain: mix.chords === 'block' ? 0.45 : 0.5 });
  if (mix.bass !== 'off') out.push({ part: mix.bass === 'halftime' ? 'bass halftime' : 'bass rolling', sound: 'sub', gain: 0.95 });
  if (mix.melody !== 'off') out.push({ part: mix.melody === 'sparse' ? 'melody sparse' : 'melody busy', sound: 'pluck', gain: 0.7 });
  if (mix.arp) out.push({ part: 'arp', sound: 'keys', gain: 0.35 });
  return out;
}

const PART_LABEL: Record<ClipPart, string> = {
  'chords block': 'Chords', 'chords stabs': 'Stabs', 'bass halftime': 'Bass halftime', 'bass rolling': 'Bass rolling',
  'melody sparse': 'Melody sparse', 'melody busy': 'Melody busy', arp: 'Arp',
};

export function ProgressionsPanel({ synth, onKey }: { synth: { current: KeysSynth }; onKey?: (key: string) => void }) {
  const [mood, setMood] = useState('');
  const [keyFilter, setKeyFilter] = useState('');
  const picks = useMemo(() => progressionPicks(mood, keyFilter), [mood, keyFilter]);
  const [sel, setSel] = useState<Pick>(() => pickOfEntry(CLIP_LIBRARY[0]!, 0));
  const [melodySeed, setMelodySeed] = useState<number | undefined>(undefined);
  const [mix, setMix] = useState<Mix>({ chords: 'block', bass: 'halftime', melody: 'sparse', arp: false });
  const [bpm, setBpm] = useState(BPM_DEFAULT);
  const [playing, setPlaying] = useState(false);
  const [beat, setBeat] = useState(0);

  const clips = useMemo(() => {
    try { return { set: clipSet({ key: sel.key, progression: sel.progression, sevenths: sel.sevenths, seed: sel.seed, melodySeed, bpm }), error: '' }; }
    catch (e) { return { set: null, error: (e as Error).message }; }
  }, [sel, melodySeed, bpm]);
  const set = clips.set;

  const choose = (p: Pick) => { setSel(p); setMelodySeed(undefined); onKey?.(p.key); };

  // The player: a look-ahead scheduler on the audio clock. Changes to the mix or tempo apply on the next notes.
  const live = useRef({ mix, set, bpm });
  live.current = { mix, set, bpm };
  const anchor = useRef({ time: 0, beat: 0, spb: 60 / BPM_DEFAULT });
  useEffect(() => {
    if (!playing) return;
    const s = synth.current;
    s.ensure();
    const ahead = 0.15;
    anchor.current = { time: s.now + 0.08, beat: 0, spb: 60 / live.current.bpm };
    let cursor = 0;
    const tick = () => {
      const { mix: m, set: cs, bpm: b } = live.current;
      if (!cs) return;
      const spb = 60 / b;
      const a = anchor.current;
      if (spb !== a.spb) { const now = s.now; anchor.current = { time: now, beat: a.beat + (now - a.time) / a.spb, spb }; }
      const an = anchor.current;
      const horizon = an.beat + (s.now + ahead - an.time) / spb;
      if (horizon <= cursor) return;
      const len = cs.beats;
      for (const { part, sound, gain } of activeParts(m)) {
        for (const [start, dur, pitch, vel] of cs.parts[part] as Note[]) {
          // Every loop pass whose copy of this note starts inside [cursor, horizon).
          const first = Math.ceil((cursor - start) / len);
          for (let k = Math.max(0, first); start + k * len < horizon; k++) {
            const at = an.time + (start + k * len - an.beat) * spb;
            s.schedule(pitch, Math.max(at, s.now), dur * spb, (vel / 127) * gain, sound);
          }
        }
      }
      cursor = horizon;
      setBeat(((an.beat + (s.now - an.time) / spb) % len + len) % len);
    };
    tick();
    const id = setInterval(tick, 25);
    return () => clearInterval(id);
  }, [playing, synth]);

  const nowChord = set && playing ? set.plan.timeline.find((t) => beat >= t.start && beat < t.start + t.beats)?.chord ?? null : null;

  // MIDI files for each part, as object URLs so they can be dragged out of the page (Chrome, Edge, Brave) or downloaded.
  const base = set ? `${keyLabel(sel.key)} · ${romansLabel(set.romans)} · ${sel.words[0] ?? 'progression'}` : '';
  const files = useMemo(() => {
    if (!set) return [];
    const one = (name: string, tracks: { name: string; notes: Note[] }[]) => {
      const blob = new Blob([writeMidi(tracks.map((t) => ({ ...t, channel: 0 })), { bpm }) as Uint8Array<ArrayBuffer>], { type: 'audio/midi' });
      return { name, url: URL.createObjectURL(blob) };
    };
    const parts = (Object.keys(PART_LABEL) as ClipPart[]).map((p) => ({ part: p as ClipPart | 'all', label: PART_LABEL[p], ...one(`${base} · ${p}${melodySeed !== undefined && p.startsWith('melody') ? ` s${melodySeed}` : ''}.mid`, [{ name: `${PART_LABEL[p]} · ${set.chordNames.join(' ')}`, notes: set.parts[p] }]) }));
    const all = activeParts(mix).map((a) => ({ name: PART_LABEL[a.part], notes: set.parts[a.part] }));
    return [...parts, { part: 'all' as const, label: 'What is playing (one file, a track per part)', ...one(`${base} · mix.mid`, all) }];
  }, [set, bpm, mix, base, melodySeed]);
  useEffect(() => () => { for (const f of files) URL.revokeObjectURL(f.url); }, [files]);

  const drag = useCallback((e: React.DragEvent, f: { name: string; url: string }) => {
    e.dataTransfer.effectAllowed = 'copy';
    e.dataTransfer.setData('DownloadURL', `audio/midi:${f.name}:${f.url}`);
    e.dataTransfer.setData('text/plain', f.name);
  }, []);

  const seg = <T extends string>(label: string, value: T, options: readonly T[], onPick: (v: T) => void) => (
    <div className="kp-seg" role="group" aria-label={label}>
      <span className="keys-dim">{label}</span>
      {options.map((o) => <button key={o} className={value === o ? 'on' : ''} aria-pressed={value === o} onClick={() => onPick(o)}>{o}</button>)}
    </div>
  );

  return (
    <section className="keys-card keys-progs" aria-label="Progressions">
      <div className="keys-progtop">
        <h2>Progressions <small className="keys-dim">chords, bass, melody and arp that agree · drag any part into Live</small></h2>
      </div>
      <div className="kp-filters">
        <div className="kp-chips" role="group" aria-label="Mood">
          <button className={!mood ? 'on' : ''} onClick={() => setMood('')}>any mood</button>
          {MOODS.map((m) => <button key={m} className={mood === m ? 'on' : ''} onClick={() => setMood(m)}>{m}</button>)}
        </div>
        <select aria-label="Key" value={keyFilter} onChange={(e) => setKeyFilter(e.target.value)}>
          <option value="">Picks, each in its own key</option>
          {PROGRESSION_KEYS.map((k) => <option key={k} value={k}>Every progression in {k}</option>)}
        </select>
        <span className="keys-dim keys-small">{picks.length} of {keyFilter ? PROGRESSIONS.length : CLIP_LIBRARY.length}</span>
      </div>

      <div className="kp-list" role="listbox" aria-label="Progressions">
        {picks.length === 0 && <p className="keys-dim">Nothing for that mood in that key. Try another mood or the picks.</p>}
        {picks.map((p) => {
          const on = p.key === sel.key && p.progression === sel.progression;
          return (
            <button key={`${p.key}|${p.progression}`} role="option" aria-selected={on} className={`kp-item${on ? ' on' : ''}`} onClick={() => choose(p)} title={p.feel}>
              <b>{p.title}</b>
              <span className="keys-dim keys-small">{p.words.slice(0, 3).join(' · ')}</span>
            </button>
          );
        })}
      </div>

      {clips.error && <p className="keys-warn">{clips.error}</p>}
      {set && (
        <div className="kp-player">
          <div className="kp-now">
            <div>
              <div className="keys-dim keys-small">{set.plan.key} · {set.plan.progression.name}</div>
              {sel.feel && <p className="kp-feel">{sel.feel}</p>}
            </div>
            <div className="keys-strip">
              {set.chordNames.map((c, i) => (
                <div key={i} className={`keys-chordcard small${nowChord === i ? ' focus' : ''}`}>
                  <span className="keys-roman-label">{set.romans[i]}</span><b>{c}</b>
                </div>
              ))}
            </div>
          </div>
          <div className="kp-controls">
            <button className="keys-btn" onClick={() => { synth.current.ensure(); setPlaying((p) => !p); }}>{playing ? 'Stop' : 'Play'}</button>
            <label className="keys-vol">{bpm} bpm <input type="range" min={70} max={180} value={bpm} onChange={(e) => setBpm(Number(e.target.value))} /></label>
            <button className="keys-btn ghost" onClick={() => setMelodySeed(Math.floor(Math.random() * 1_000_000))} title="A new melody over the same chords and bass">Re-roll melody</button>
            {melodySeed !== undefined && <button className="keys-link" onClick={() => setMelodySeed(undefined)}>back to the library melody</button>}
          </div>
          <div className="kp-mix">
            {seg('Chords', mix.chords, ['off', 'block', 'stabs'] as const, (v) => setMix((m) => ({ ...m, chords: v })))}
            {seg('Bass', mix.bass, ['off', 'halftime', 'rolling'] as const, (v) => setMix((m) => ({ ...m, bass: v })))}
            {seg('Melody', mix.melody, ['off', 'sparse', 'busy'] as const, (v) => setMix((m) => ({ ...m, melody: v })))}
            {seg('Arp', mix.arp ? 'on' : 'off', ['off', 'on'] as const, (v) => setMix((m) => ({ ...m, arp: v === 'on' })))}
          </div>
          <div className="kp-files">
            <span className="keys-dim keys-small">Drag into Live, or click to download:</span>
            {files.map((f) => (
              <a key={f.part} className={`kp-file${f.part === 'all' ? ' all' : ''}`} href={f.url} download={f.name} draggable onDragStart={(e) => drag(e, f)} title={f.name}>
                ⇩ {f.label}
              </a>
            ))}
          </div>
          <p className="keys-dim keys-small">8 bars, chords two bars each. The same clips (with the library melody) are in the project's MIDI folder and the VT Chord Playground set. Sound here is a sketch: the real sounds are in Live.</p>
        </div>
      )}
    </section>
  );
}
