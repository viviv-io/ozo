// Create: "A whole new way of creating music." A song maker for people who never learned a DAW.
// Start from a spark (a mood word, a key, a tempo, a few of your own sounds), then shape five plain-language parts,
// arrange the sections by dragging, and print any part to audio to reuse. Used by ozo's Create page and the isolated
// demo (demo.html). Runs on plain scripts: no model anywhere.

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as RKey, type ReactNode } from 'react';
import { PrimaryButton, Segmented } from 'maia-ui';
import { LENGTHS, type LengthId } from './arrange';
import { Player, Samples, render, wav, type Allow } from './engine';
import { commit, redo, start, undo, type History } from './history';
import { SLOTS, audioUrl, loadCredits, loadLibrary, slotKey, suggestSlot, toRef, type Credit, type LibSound, type Slot } from './library';
import {
  DRUMS, MOODS, PARTS, PART_IDS, SECTION_KINDS, STEPS_PER_BAR, applyMood, arrangeFor, sparkSong, events, layout, moodFromWord, moveSection, newSong,
  patchSection, progressionOf, section, setPart, tryAnother, type PartId, type PartState, type SectionKind, type Song, type SoundRef,
} from './song';
import { NOTE_NAMES, SCALES, theory } from './theory';
import './create.css';

/** Every control here and what it runs on (AGENTS.md, "Say what needs AI"). All script: no model is used. */
export const SETTINGS = [
  { id: 'spark', label: 'Spark: mood word, key, scale, tempo', runs_on: 'script', model: null },
  { id: 'spark-me', label: 'Spark me (new ideas for unlocked parts)', runs_on: 'script', model: null },
  { id: 'part-controls', label: 'Busier, brighter, closer, louder per part', runs_on: 'script', model: null },
  { id: 'try-another', label: 'Try another / Lock per part', runs_on: 'script', model: null },
  { id: 'sections', label: 'Arrange sections by dragging', runs_on: 'script', model: null },
  { id: 'length', label: 'Song length: sketch, song or full song (about 3 minutes), rolled', runs_on: 'script', model: null },
  { id: 'library-seeds', label: 'Start from your own sounds', runs_on: 'script', model: null },
  { id: 'print', label: 'Print a part or the song to audio', runs_on: 'script', model: null },
] as const;

const CONTROLS: { id: keyof Pick<PartState, 'busy' | 'bright' | 'near' | 'level'>; lo: string; hi: string; tip: string }[] = [
  { id: 'busy', lo: 'Sparser', hi: 'Busier', tip: 'How many notes or hits it plays. The pattern stays the same idea, just fuller or emptier.' },
  { id: 'bright', lo: 'Darker', hi: 'Brighter', tip: 'Darker cuts the high end (a low-pass filter); brighter lets it all through.' },
  { id: 'near', lo: 'Further', hi: 'Closer', tip: 'Further puts it in a bigger room: more echo (reverb), softer edges. Closer is dry and up front.' },
  { id: 'level', lo: 'Less', hi: 'More', tip: 'How loud this part is in the mix.' },
];

interface Printed { id: string; name: string; url: string; buffer: AudioBuffer; part: PartId | null; seconds: number; sources: string[]; left: string[]; tempo: number; bars: number; root: number }

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['range', 'checkbox', 'button'].includes((t as HTMLInputElement).type)) || t.isContentEditable);
const seed = () => Math.floor(Math.random() * 1e9);
const PART_COLOUR: Record<PartId, string> = { beat: '#ef8a5a', bass: '#8f7cf2', chords: '#5ac8c0', melody: '#f2c94c', texture: '#9db4d6' };

function Term({ tip, children }: { tip: string; children: ReactNode }) {
  return <abbr className="cr-term" title={tip} tabIndex={0}>{children}</abbr>;
}

export function CreateView({ standalone = false, onPlayer }: { standalone?: boolean; onPlayer?: (p: Player | null) => void }) {
  // the page opens on a full song (experiment/spark-station): about 3 minutes, intro to outro
  const [hist, setHist] = useState<History<Song>>(() => { const s0 = seed(); return start(arrangeFor(newSong(s0), 180, s0)); });
  const song = hist.present;
  const songRef = useRef(song); songRef.current = song;
  const change = useCallback((f: (s: Song) => Song, key = '') => setHist((h) => commit(h, f(h.present), key)), []);

  const samples = useMemo(() => new Samples(audioUrl), []);
  const player = useRef<Player | null>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState({ section: -1, step: -1 });
  const [selected, setSelected] = useState(2);
  const [loopSel, setLoopSel] = useState(false);
  const [panel, setPanel] = useState<null | 'library' | 'keys'>(null);
  const [target, setTarget] = useState<string>('texture');
  const [lib, setLib] = useState<LibSound[] | null>(null);
  const [libError, setLibError] = useState('');
  const [credits, setCredits] = useState<Record<string, Credit>>({});
  const [printed, setPrinted] = useState<Printed[]>([]);
  const [busy, setBusy] = useState('');
  const [say, setSay] = useState('');
  const [keepSpark, setKeepSpark] = useState(false);
  // how long Spark me rolls a song (experiment/spark-station: full songs of about 3 minutes by default)
  const [length, setLength] = useState<LengthId>('full');
  const lengthSec = LENGTHS.find((l) => l.id === length)!.seconds;
  const [word, setWord] = useState('');
  const drag = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const preview = useRef<HTMLAudioElement | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  // the player lives for the page's life; no AudioContext before the first Play
  useEffect(() => {
    const p = new Player(() => songRef.current, samples);
    player.current = p; onPlayer?.(p);
    return () => { p.dispose(); player.current = null; onPlayer?.(null); };
  }, [samples]);
  useEffect(() => { player.current?.update(); }, [song]);
  useEffect(() => { if (player.current) player.current.loop = loopSel ? selected : null; }, [loopSel, selected]);
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = 0;
    const loop = (t: number) => { if (t - last > 60) { last = t; const q = player.current?.position(); if (q) setPos({ section: q.section, step: q.step }); } raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  // your library, through ozo's own routes; without them, the built-in sounds play alone
  useEffect(() => {
    const ac = new AbortController();
    loadLibrary(ac.signal).then(setLib, (e) => { if (!ac.signal.aborted) setLibError(String(e.message ?? e)); });
    return () => ac.abort();
  }, []);
  const used = useMemo(() => [...PART_IDS.map((p) => song.parts[p].sound), ...DRUMS.map((d) => song.drums[d])].filter((s): s is SoundRef => !!s), [song]);
  useEffect(() => {
    const need = used.filter((s) => !s.frozen && !credits[s.path]).map((s) => s.path);
    if (need.length) loadCredits(need).then((c) => setCredits((o) => ({ ...o, ...c })), () => setCredits((o) => ({ ...o, ...Object.fromEntries(need.map((p) => [p, { library: 'unknown: the credits route is not reachable', maker: '', own: false, rights: 'unknown', file: p, line: `${p}: unknown [unknown]` }])) })));
  }, [used]);
  /** Prints use only sounds whose rights allow it: unknown never goes into a file that could leave this machine. */
  const allow: Allow = useCallback((s) => !!s.frozen || (credits[s.path]?.rights ?? 'unknown') !== 'unknown', [credits]);

  const toggle = useCallback(async () => {
    const p = player.current; if (!p) return;
    if (p.playing) { p.stop(); setPlaying(false); setPos({ section: -1, step: -1 }); setSay('Stopped.'); return; }
    await p.start(loopSel ? selected : 0); setPlaying(true); setSay('Playing.');
  }, [loopSel, selected]);
  const playFrom = async (i: number) => { setSelected(i); const p = player.current; if (!p) return; await p.start(i); setPlaying(true); };

  const closePanel = useCallback(() => { setPanel(null); preview.current?.pause(); opener.current?.focus?.(); }, []);
  const openPanel = (which: 'library' | 'keys', from?: HTMLElement | null, slot?: string) => { opener.current = from ?? (document.activeElement as HTMLElement); if (slot) setTarget(slot); setPanel(which); };
  useEffect(() => { if (panel) panelRef.current?.querySelector<HTMLElement>('input,button')?.focus(); }, [panel]);

  // keys: Space plays, ⌘Z undoes, ⇧⌘Z redoes, ? shows the keys, Esc closes a panel
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && panel) { e.preventDefault(); closePanel(); return; }
      if (isTyping(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); setHist((h) => (e.shiftKey ? redo(h) : undo(h))); setSay(e.shiftKey ? 'Redone.' : 'Undone.'); return; }
      if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); setHist(redo); setSay('Redone.'); return; }
      if (mod || e.altKey) return;
      const onButton = e.target instanceof HTMLElement && ['BUTTON', 'A', 'SUMMARY'].includes(e.target.tagName);
      if (e.key === ' ' && !onButton && !(e.target instanceof HTMLElement && e.target.closest('.cr-sec'))) { e.preventDefault(); void toggle(); }
      if (e.key === '?' || (e.key === '/' && e.shiftKey)) { e.preventDefault(); openPanel('keys'); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [panel, toggle, closePanel]);

  const doSpark = () => { change((s) => sparkSong(s, seed(), keepSpark, lengthSec)); setSelected(0); setSay(`${keepSpark ? 'New ideas for every unlocked part' : 'A new spark: new mood, key, tempo and ideas for every unlocked part'}, arranged as a ${LENGTHS.find((l) => l.id === length)!.label.toLowerCase()}.`); };
  const stretch = (id: LengthId) => { const l = LENGTHS.find((x) => x.id === id)!; setLength(id); change((s) => arrangeFor(s, l.seconds, seed())); setSelected(0); setSay(`Rearranged as a ${l.label.toLowerCase()}: about ${Math.floor(l.seconds / 60)}:${String(l.seconds % 60).padStart(2, '0')}.`); };
  const useWord = () => { if (!word.trim()) return; const m = moodFromWord(word); change((s) => applyMood(s, m, word.trim().toLowerCase())); setSay(`“${word.trim()}” reads as ${m.label.toLowerCase()}.`); };

  const assign = (slot: Slot, ref: SoundRef | null) => {
    change((s) => (slot.part === 'beat' ? { ...s, drums: { ...s.drums, [slot.drum]: ref ?? undefined } } : setPart(s, slot.part, { sound: ref })));
    setSay(ref ? `${ref.name} now plays the ${SLOTS.find((x) => x.key === slotKey(slot))?.label.toLowerCase()}.` : 'Back to the built-in sound.');
  };

  const print = async (part: PartId | null) => {
    if (busy) return;
    setBusy(part ? `Printing the ${PARTS[part].label.toLowerCase()}…` : 'Printing the whole song…');
    try {
      const s = songRef.current;
      const refs = part ? (part === 'beat' ? DRUMS.map((d) => s.drums[d]) : [s.parts[part].sound]) : used;
      const inUse = refs.filter((r): r is SoundRef => !!r);
      const left = inUse.filter((r) => !allow(r)).map((r) => r.name);
      const buf = await render(s, samples, part, allow);
      const id = `p${Date.now().toString(36)}`;
      const name = `${part ? PARTS[part].label : 'Song'} ${theory().name(s.root)} ${s.scale} ${s.tempo}bpm ${s.word || s.mood}`;
      const sources = inUse.filter(allow).map((r) => (r.frozen ? `${r.name} (printed here)` : credits[r.path]?.line ?? r.name));
      setPrinted((list) => [{ id, name, url: URL.createObjectURL(wav(buf)), buffer: buf, part, seconds: buf.duration, sources, left, tempo: s.tempo, bars: layout(s).bars, root: s.root }, ...list]);
      setSay(`Printed: ${name}, ${buf.duration.toFixed(1)} seconds.${left.length ? ` Left out (unknown rights): ${left.join(', ')}.` : ''}`);
    } catch (e) { setSay(`Could not print: ${String((e as Error).message ?? e)}`); }
    finally { setBusy(''); }
  };
  const reuse = (pr: Printed, p: PartId) => {
    const path = `printed:${pr.id}`;
    samples.put(path, pr.buffer);
    const ref: SoundRef = { id: path, path, name: pr.name, kind: 'printed', source: 'printed on this page', frozen: true, tempo: pr.tempo, bars: pr.bars, root: pr.root };
    if (p === 'beat') return;
    change((s) => setPart(s, p, { sound: ref }));
    setSay(`${pr.name} now plays the ${PARTS[p].label.toLowerCase()}, bar by bar as printed.${pr.root !== songRef.current.root ? ' It was printed in another key, so it will clash.' : ''}`);
  };

  // sections: drag with a mouse, or focus one and use Alt+arrows, Delete, Enter
  const secKey = (e: RKey<HTMLLIElement>, i: number) => {
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault(); const to = i + (e.key === 'ArrowLeft' ? -1 : 1);
      change((s) => moveSection(s, i, to)); setSelected(Math.max(0, Math.min(song.sections.length - 1, to)));
      requestAnimationFrame(() => document.querySelectorAll<HTMLElement>('.cr-sec')[to]?.focus());
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault(); const to = Math.max(0, Math.min(song.sections.length - 1, i + (e.key === 'ArrowLeft' ? -1 : 1)));
      setSelected(to); document.querySelectorAll<HTMLElement>('.cr-sec')[to]?.focus();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && song.sections.length > 1) {
      e.preventDefault(); change((s) => ({ ...s, sections: s.sections.filter((_, j) => j !== i) })); setSelected(Math.max(0, i - 1));
    } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void playFrom(i); }
  };

  const lay = layout(song);
  const view = playing && pos.section >= 0 ? pos.section : Math.min(selected, song.sections.length - 1);
  const localStep = playing && pos.section === view ? pos.step - lay.sections[view].startBar * STEPS_PER_BAR : -1;
  const th = theory();
  const prog = progressionOf(song);
  const chordNames = new Set(prog.chords.map((c) => c.symbol)).size === 1 ? [`${prog.chords[0].symbol} (one chord: a drone)`] : prog.chords.map((c) => c.symbol);
  const minutes = (lay.steps * 60 / song.tempo / 4);

  return (
    <div className={`cr ${standalone ? 'cr-standalone' : ''}`}>
      <header className="cr-top">
        <div>
          <h1>A whole new way of creating music.</h1>
          <p className="cr-line">A song maker for people who never learned a <Term tip="A DAW (digital audio workstation) is the big studio program most music is made in. You don't need one here.">DAW</Term>. Start from a spark, shape each part with plain controls, and keep what you like. Everything stays in one key, so it always sounds like music.</p>
        </div>
        <span className="cr-badge" title="Runs on plain scripts: no AI model is used anywhere on this page">script</span>
      </header>

      <section className="cr-card cr-spark" aria-labelledby="cr-spark-h">
        <h2 id="cr-spark-h">1. Start from a spark</h2>
        <div className="cr-moods" role="group" aria-label="Mood">
          {MOODS.map((m) => <button key={m.id} className="cr-chip" aria-pressed={song.mood === m.id} onClick={() => { change((s) => applyMood(s, m)); setSay(`${m.label}: ${SCALES.find((x) => x.id === m.scale)?.label.toLowerCase()} at ${m.tempo}.`); }}>{m.label}</button>)}
          <form className="cr-word" onSubmit={(e) => { e.preventDefault(); useWord(); }}>
            <label><span className="cr-sr">A word for the mood or style</span><input value={word} onChange={(e) => setWord(e.target.value)} placeholder="or a word: rainy, jungle, laser…" /></label>
            <button type="submit" className="cr-btn">Use it</button>
          </form>
        </div>
        <div className="cr-row">
          <label className="cr-field"><Term tip="The key is the home note the whole song is built around. Every part uses only notes that belong to it.">Key</Term>
            <select value={song.root} onChange={(e) => change((s) => ({ ...s, root: Number(e.target.value) }))}>{NOTE_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}</select>
          </label>
          <label className="cr-field"><Term tip="The scale is which notes around the home note are allowed. It sets the feeling: minor is darker, major brighter.">Scale</Term>
            <select value={song.scale} onChange={(e) => change((s) => ({ ...s, scale: e.target.value }))}>{SCALES.map((s) => <option key={s.id} value={s.id}>{s.label}: {s.hint}</option>)}</select>
          </label>
          <label className="cr-field cr-tempo"><Term tip="Tempo is speed, in beats per minute (BPM).">Tempo</Term>
            <input type="range" min={60} max={180} value={song.tempo} onChange={(e) => change((s) => ({ ...s, tempo: Number(e.target.value) }), 'tempo')} aria-valuetext={`${song.tempo} beats per minute`} />
            <output>{song.tempo} <small>BPM</small></output>
          </label>
          <label className="cr-field"><Term tip="The feel is the drum groove: half-time is heavy and slow, four-on-the-floor is dance, breaks roll fast, lazy swings.">Groove</Term>
            <select value={song.feel} onChange={(e) => change((s) => ({ ...s, feel: e.target.value as Song['feel'] }))}>
              <option value="halftime">Half-time (heavy)</option><option value="four">Four on the floor (dance)</option><option value="break">Breaks (rolling)</option><option value="lazy">Lazy swing</option>
            </select>
          </label>
        </div>
        <div className="cr-row cr-sparkrow">
          <button className="cr-big" onClick={doSpark}>Spark me</button>
          <label className="cr-check"><input type="checkbox" checked={keepSpark} onChange={(e) => setKeepSpark(e.target.checked)} /> Keep my mood, key and tempo</label>
          <button className="cr-btn" onClick={(e) => openPanel('library', e.currentTarget)}>Start from my sounds{used.filter((u) => !u.frozen).length ? ` (${used.filter((u) => !u.frozen).length})` : ''}</button>
          <span className="cr-dim">Chords: <Term tip={`The chord progression: the order of chords the song cycles through. Bass and melody follow it. This one is “${prog.name}” (${prog.romans.join(' ')}), from the shared theory library, picked for the mood. Try another on Chords picks a different one.`}>{chordNames.join(' → ')}</Term></span>
        </div>
      </section>

      <section className="cr-card" aria-labelledby="cr-arr-h">
        <div className="cr-head cr-arrhead">
          <h2 id="cr-arr-h">2. Arrange it</h2>
          <PrimaryButton className="cr-playsong" onClick={() => void toggle()} aria-pressed={playing} title="Play the whole arrangement from the top (Space)">{playing ? '■ Stop' : '▶ Play the song'}</PrimaryButton>
          <Segmented label="Song length" value={length} onChange={stretch} options={LENGTHS.map((l) => ({ value: l.id, label: `${l.label} ${Math.floor(l.seconds / 60)}:${String(l.seconds % 60).padStart(2, '0')}` }))} />
          <span className="cr-dim">Drag sections to reorder (or focus one: Alt+←/→ moves, Delete removes, Enter plays from there). {lay.bars} <Term tip="A bar is one count of 1-2-3-4.">bars</Term>, about {Math.floor(minutes / 60)}:{String(Math.round(minutes % 60)).padStart(2, '0')}.</span>
        </div>
        <ol className="cr-secs" aria-label="Sections, in order">
          {song.sections.map((s, i) => {
            const k = SECTION_KINDS[s.kind];
            const now = playing && pos.section === i;
            return (
              <li key={s.id} className={`cr-sec ${i === selected ? 'sel' : ''} ${now ? 'now' : ''} ${dragOver === i ? 'over' : ''}`} style={{ ['--sec' as string]: k.colour, flexGrow: s.bars }}
                tabIndex={0} draggable aria-label={`${k.label}, ${s.bars} bars, section ${i + 1} of ${song.sections.length}${now ? ', playing' : ''}`}
                onClick={() => setSelected(i)} onKeyDown={(e) => { if (e.target === e.currentTarget) secKey(e, i); }}
                onDragStart={(e) => { drag.current = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); }}
                onDragOver={(e) => { e.preventDefault(); setDragOver(i); }} onDragLeave={() => setDragOver((d) => (d === i ? null : d))}
                onDrop={(e) => { e.preventDefault(); const from = drag.current; setDragOver(null); drag.current = null; if (from !== null && from !== i) { change((x) => moveSection(x, from, i)); setSelected(i); setSay(`Moved the ${SECTION_KINDS[song.sections[from].kind].label.toLowerCase()}.`); } }}
                onDragEnd={() => { drag.current = null; setDragOver(null); }} title={k.line}>
                <div className="cr-sec-top"><b>{k.label}</b>
                  <button className="cr-mini" onClick={(e) => { e.stopPropagation(); change((x) => patchSection(x, i, { bars: s.bars === 4 ? 8 : s.bars === 8 ? 16 : 4 })); }} title="Length: 4, 8 or 16 bars">{s.bars} bars</button>
                  {song.sections.length > 1 && <button className="cr-mini" aria-label={`Remove this ${k.label}`} title="Remove" onClick={(e) => { e.stopPropagation(); change((x) => ({ ...x, sections: x.sections.filter((_, j) => j !== i) })); setSelected(Math.max(0, i - 1)); }}>×</button>}
                </div>
                <div className="cr-dots" role="group" aria-label={`Parts playing in this ${k.label}`}>
                  {PART_IDS.map((p) => <button key={p} className="cr-dot" style={{ ['--c' as string]: PART_COLOUR[p] }} aria-pressed={s.parts[p]} title={`${PARTS[p].label} ${s.parts[p] ? 'plays' : 'is silent'} here (click to switch)`} aria-label={PARTS[p].label}
                    onClick={(e) => { e.stopPropagation(); change((x) => patchSection(x, i, { parts: { ...s.parts, [p]: !s.parts[p] } })); }} />)}
                </div>
                <button className="cr-mini cr-from" onClick={(e) => { e.stopPropagation(); void playFrom(i); }} aria-label={`Play from this ${k.label}`} title="Play from here">▶</button>
                {now && <div className="cr-sec-head" style={{ left: `${(100 * (pos.step - lay.sections[i].startBar * STEPS_PER_BAR)) / (s.bars * STEPS_PER_BAR)}%` }} />}
              </li>
            );
          })}
        </ol>
        <div className="cr-row cr-add">
          <span className="cr-dim">Add:</span>
          {(Object.keys(SECTION_KINDS) as SectionKind[]).map((k) => <button key={k} className="cr-chip" style={{ ['--sec' as string]: SECTION_KINDS[k].colour }} title={SECTION_KINDS[k].line}
            onClick={() => { change((s) => ({ ...s, sections: [...s.sections.slice(0, selected + 1), section(k), ...s.sections.slice(selected + 1)] })); setSelected(selected + 1); }}>+ {SECTION_KINDS[k].label}</button>)}
          <label className="cr-check"><input type="checkbox" checked={loopSel} onChange={(e) => setLoopSel(e.target.checked)} /> Loop the selected section</label>
        </div>
      </section>

      <section aria-labelledby="cr-parts-h">
        <h2 id="cr-parts-h" className="cr-h2out">3. Shape each part <small className="cr-dim">showing the {SECTION_KINDS[song.sections[view].kind].label.toLowerCase()} ({view + 1} of {song.sections.length})</small></h2>
        <div className="cr-lanes">
          {PART_IDS.map((p) => <Lane key={p} id={p} song={song} view={view} localStep={localStep} change={change}
            onSound={(el) => openPanel('library', el, p === 'beat' ? 'beat:kick' : p)} onPrint={() => void print(p)} busy={!!busy}
            onTry={() => { change((s) => tryAnother(s, p, seed())); setSay(`A new ${PARTS[p].label.toLowerCase()} idea.`); }} />)}
        </div>
      </section>

      {printed.length > 0 && (
        <section className="cr-card" aria-labelledby="cr-printed-h">
          <h2 id="cr-printed-h">Printed audio <small className="cr-dim">to resample, or to reuse here as a part's sound</small></h2>
          <ul className="cr-printed">
            {printed.map((pr) => (
              <li key={pr.id}>
                <audio controls src={pr.url} preload="none" aria-label={pr.name} />
                <div><b>{pr.name}</b> <span className="cr-dim">{pr.seconds.toFixed(1)} s</span>
                  <div className="cr-dim cr-small">Made from: built-in synth sounds{pr.sources.length ? `, ${pr.sources.join('; ')}` : ''}.{pr.left.length ? ` Left out, unknown rights: ${pr.left.join(', ')}.` : ''}</div>
                </div>
                <a className="cr-btn" href={pr.url} download={`${pr.name}.wav`}>Save WAV</a>
                <select aria-label="Reuse as a part's sound" value="" onChange={(e) => e.target.value && reuse(pr, e.target.value as PartId)}>
                  <option value="">Reuse as…</option>{PART_IDS.filter((p) => p !== 'beat').map((p) => <option key={p} value={p}>{PARTS[p].label}</option>)}
                </select>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="cr-card cr-credits" aria-labelledby="cr-credits-h">
        <h2 id="cr-credits-h">Every sound, credited</h2>
        <ul>
          <li><b>Built-in sounds</b>: every part not given one of your sounds is played by this page's own synth code (Web Audio oscillators and noise). No samples. <span className="cr-rights ok">shareable</span></li>
          {used.map((u) => {
            const c = credits[u.path];
            const where = PART_IDS.filter((p) => song.parts[p].sound?.path === u.path).map((p) => PARTS[p].label).concat(DRUMS.filter((d) => song.drums[d]?.path === u.path).map((d) => `Beat ${d}`)).join(', ');
            return <li key={u.path}><b>{u.name}</b> <span className="cr-dim">({where})</span>: {u.frozen ? 'printed on this page from the sounds credited here' : c ? c.line : 'looking up…'}
              {!u.frozen && c && <span className={`cr-rights ${c.rights === 'unknown' ? 'bad' : 'ok'}`} title={c.rights === 'unknown' ? 'Unknown rights: it plays here, but it is left out of anything you print.' : 'What you may do with it'}>{c.rights}</span>}</li>;
          })}
        </ul>
        <p className="cr-dim cr-small">Chords, bass and melody come from the shared theory package (theory): a progression tagged for the mood, voice-led chords, and a bassline and melody that agree with them. A sound's pitch is taken as the key's home note; drums are not tuned.</p>
      </section>

      <div className="cr-bar" role="toolbar" aria-label="Player">
        <button className="cr-play" onClick={() => void toggle()} aria-pressed={playing}>{playing ? 'Stop' : 'Play'}</button>
        <span className="cr-stat">{th.name(song.root)} {SCALES.find((s) => s.id === song.scale)?.label.toLowerCase()} · {song.tempo} BPM{playing && pos.section >= 0 ? ` · ${SECTION_KINDS[song.sections[pos.section]?.kind ?? 'intro'].label}, bar ${Math.floor(pos.step / STEPS_PER_BAR) - lay.sections[pos.section].startBar + 1}` : ''}</span>
        <button className="cr-btn" onClick={() => setHist(undo)} disabled={!hist.past.length} title="Undo (⌘Z)">Undo</button>
        <button className="cr-btn" onClick={() => setHist(redo)} disabled={!hist.future.length} title="Redo (⇧⌘Z)">Redo</button>
        <button className="cr-btn" onClick={() => void print(null)} disabled={!!busy} title="Render the whole song to a WAV file">Print the song</button>
        <button className="cr-btn" onClick={(e) => openPanel('keys', e.currentTarget)} aria-label="Keyboard keys" title="Keys (?)">?</button>
        <span className="cr-live" role="status" aria-live="polite">{busy || say}</span>
      </div>

      {panel && <div className="cr-scrim" onClick={closePanel} />}
      {panel === 'keys' && (
        <div className="cr-panel cr-keys" role="dialog" aria-modal="true" aria-label="Keyboard keys" ref={panelRef}>
          <h2>Keys</h2>
          <dl>
            <dt>Space</dt><dd>Play or stop</dd>
            <dt>⌘Z / Ctrl+Z</dt><dd>Undo</dd>
            <dt>⇧⌘Z / Ctrl+Y</dt><dd>Redo</dd>
            <dt>Tab</dt><dd>Move between controls; arrows move a slider</dd>
            <dt>Alt+← / →</dt><dd>On a section: move it earlier or later</dd>
            <dt>Delete</dt><dd>On a section: remove it</dd>
            <dt>Enter</dt><dd>On a section: play from there</dd>
            <dt>?</dt><dd>This list</dd>
            <dt>Esc</dt><dd>Close a panel</dd>
          </dl>
          <button className="cr-btn" onClick={closePanel}>Close</button>
        </div>
      )}
      {panel === 'library' && <LibraryPanel refEl={panelRef} lib={lib} error={libError} song={song} target={target} setTarget={setTarget} assign={assign} preview={preview} close={closePanel} />}
    </div>
  );
}

function Lane({ id, song, view, localStep, change, onSound, onTry, onPrint, busy }: {
  id: PartId; song: Song; view: number; localStep: number; busy: boolean;
  change: (f: (s: Song) => Song, key?: string) => void; onSound: (el: HTMLElement) => void; onTry: () => void; onPrint: () => void;
}) {
  const ps = song.parts[id], info = PARTS[id];
  const sec = song.sections[view];
  const silent = !sec.parts[id];
  const sound = id === 'beat' ? (DRUMS.filter((d) => song.drums[d]).map((d) => `${d}: ${song.drums[d]!.name}`).join(', ') || 'Built-in drums') : ps.sound?.name ?? 'Built-in synth';
  return (
    <article className={`cr-lane ${ps.muted ? 'muted' : ''}`} style={{ ['--c' as string]: PART_COLOUR[id] }} aria-labelledby={`cr-lane-${id}`}>
      <div className="cr-lane-head">
        <div><h3 id={`cr-lane-${id}`}>{info.label}</h3><p className="cr-dim cr-small">{info.line}</p></div>
        <div className="cr-lane-btns">
          <button className="cr-btn" onClick={onTry} disabled={ps.locked} title={ps.locked ? 'Unlock to try another' : 'A new idea for this part only; everything else stays'}>↻ Try another</button>
          <button className="cr-btn" aria-pressed={ps.locked} onClick={() => change((s) => setPart(s, id, { locked: !ps.locked }))} title="Lock keeps this part's pattern when you press Spark me or Try another. It still follows the key and chords.">{ps.locked ? 'Locked' : 'Lock'}</button>
          <button className="cr-btn" aria-pressed={ps.muted} onClick={() => change((s) => setPart(s, id, { muted: !ps.muted }))} title="Silence this part everywhere">{ps.muted ? 'Muted' : 'Mute'}</button>
          <button className="cr-btn" onClick={onPrint} disabled={busy} title="Render this part over the whole song to audio, to save or reuse (printing, or freezing)">Print to audio</button>
        </div>
      </div>
      <div className="cr-lane-body">
        <div className="cr-ctls">
          {CONTROLS.map((c) => (
            <label key={c.id} className="cr-ctl" title={c.tip}>
              <span>{c.lo}</span>
              <input type="range" min={0} max={100} value={Math.round(ps[c.id] * 100)} aria-label={`${info.label}: ${c.lo.toLowerCase()} or ${c.hi.toLowerCase()}`} aria-valuetext={`${Math.round(ps[c.id] * 100)} percent ${c.hi.toLowerCase()}`}
                onChange={(e) => change((s) => setPart(s, id, { [c.id]: Number(e.target.value) / 100 }), `${id}.${c.id}`)} />
              <span>{c.hi}</span>
            </label>
          ))}
        </div>
        <div className="cr-roll-wrap">
          <Roll song={song} part={id} view={view} localStep={localStep} silent={silent} />
          <button className="cr-sound" onClick={(e) => onSound(e.currentTarget)} title="Choose one of your sounds for this part">Sound: {sound} ▾</button>
        </div>
      </div>
    </article>
  );
}

/** A small picture of the part's notes in the section on show, with the playhead. */
function Roll({ song, part, view, localStep, silent }: { song: Song; part: PartId; view: number; localStep: number; silent: boolean }) {
  const ev = useMemo(() => events(song, part, view), [song, part, view]);
  const steps = song.sections[view].bars * STEPS_PER_BAR, W = 400, H = 64;
  let marks: ReactNode[] = [];
  if (ev.kind === 'hits') {
    const row = { kick: 3, snare: 2, hat: 0, perc: 1 } as const;
    marks = ev.hits.map((h, i) => <rect key={i} x={(h.step / steps) * W} y={row[h.drum] * 16 + 3} width={Math.max(1.5, W / steps - 1)} height={10} opacity={0.35 + h.vel * 0.65} />);
  } else {
    const ns = ev.notes.filter((n) => n.midi >= 0);
    const lo = Math.min(...ns.map((n) => n.midi), 127), hi = Math.max(...ns.map((n) => n.midi), 0), span = Math.max(12, hi - lo + 1);
    marks = ns.map((n, i) => <rect key={i} x={(n.step / steps) * W} y={H - 4 - ((n.midi - lo + 1) / span) * (H - 8)} width={Math.max(1.5, (n.len / steps) * W - 0.5)} height={Math.max(2, (H - 8) / span)} opacity={0.4 + n.vel * 0.6} />);
  }
  const count = ev.kind === 'hits' ? ev.hits.length : ev.notes.filter((n) => n.midi >= 0).length;
  return (
    <svg className={`cr-roll ${silent ? 'silent' : ''}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={silent ? 'Silent in this section' : `${count} ${ev.kind === 'hits' ? 'hits' : 'notes'} in this section`}>
      {Array.from({ length: steps / STEPS_PER_BAR }, (_, b) => <line key={b} x1={(b * W * STEPS_PER_BAR) / steps} x2={(b * W * STEPS_PER_BAR) / steps} y1={0} y2={H} className="cr-roll-bar" />)}
      <g className="cr-roll-notes">{marks}</g>
      {localStep >= 0 && <line x1={(localStep / steps) * W} x2={(localStep / steps) * W} y1={0} y2={H} className="cr-roll-head" />}
      {silent && <text x={W / 2} y={H / 2 + 4} textAnchor="middle" className="cr-roll-silent">silent here</text>}
    </svg>
  );
}

const FILTERS: { id: string; label: string; test: (s: LibSound) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'drums', label: 'Drums', test: (s) => suggestSlot(s).part === 'beat' },
  { id: 'tonal', label: 'Synths and bass', test: (s) => ['bass', 'chords', 'melody'].includes(suggestSlot(s).part) },
  { id: 'texture', label: 'Textures and resamples', test: (s) => suggestSlot(s).part === 'texture' },
];

function LibraryPanel({ refEl, lib, error, song, target, setTarget, assign, preview, close }: {
  refEl: React.RefObject<HTMLDivElement | null>; lib: LibSound[] | null; error: string; song: Song; target: string; setTarget: (s: string) => void;
  assign: (slot: Slot, ref: SoundRef | null) => void; preview: React.MutableRefObject<HTMLAudioElement | null>; close: () => void;
}) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const slot = SLOTS.find((s) => s.key === target)!;
  const list = useMemo(() => {
    if (!lib) return [];
    const f = FILTERS.find((x) => x.id === filter)!, words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return lib.filter((s) => f.test(s) && words.every((w) => `${s.name} ${s.source} ${s.kind} ${s.tags.join(' ')}`.toLowerCase().includes(w))).slice(0, 150);
  }, [lib, q, filter]);
  const current = (k: string) => { const s = SLOTS.find((x) => x.key === k)!.slot; return s.part === 'beat' ? song.drums[s.drum] : song.parts[s.part].sound; };
  const play = (s: LibSound) => { preview.current?.pause(); const a = new Audio(audioUrl(s)); a.volume = 0.8; preview.current = a; void a.play().catch(() => undefined); };
  return (
    <div className="cr-panel cr-lib" role="dialog" aria-modal="true" aria-label="Start from my sounds" ref={refEl}>
      <div className="cr-head"><h2>Start from my sounds</h2><button className="cr-btn" onClick={close} aria-label="Close (Esc)">Close</button></div>
      <p className="cr-dim cr-small">Pick a few of your own sounds and give each a part. Tonal sounds are tuned to every chord so they stay in key; drums play as they are. Every sound you use is credited below the song, and sounds with unknown rights are left out of prints.</p>
      <div className="cr-slots" role="radiogroup" aria-label="Which part to fill">
        {SLOTS.map((s) => { const c = current(s.key); return (
          <button key={s.key} role="radio" aria-checked={target === s.key} className="cr-chip" onClick={() => setTarget(s.key)} title={c ? `Now: ${c.name}` : 'Now: built-in'}>
            {s.label}{c ? ' ●' : ''}
          </button>
        ); })}
      </div>
      <div className="cr-row cr-small">
        <span>{slot.label} plays: <b>{current(target)?.name ?? 'the built-in sound'}</b></span>
        {current(target) && <button className="cr-btn" onClick={() => assign(slot.slot, null)}>Back to built-in</button>}
      </div>
      {error && <p className="cr-warn">Your library isn't reachable from here ({error}), so the built-in sounds play. Open this page inside ozo with its server running to use your sounds.</p>}
      {!error && !lib && <p className="cr-dim">Reading your library…</p>}
      {lib && (
        <>
          <div className="cr-row">
            <label className="cr-grow"><span className="cr-sr">Search your sounds</span><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${lib.length} sounds: name, pack, tag…`} /></label>
            <div className="cr-moods" role="group" aria-label="Filter">{FILTERS.map((f) => <button key={f.id} className="cr-chip" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}</div>
          </div>
          <ul className="cr-liblist">
            {list.map((s) => { const sug = suggestSlot(s); return (
              <li key={s.id + s.path}>
                <button className="cr-mini" onClick={() => play(s)} aria-label={`Preview ${s.name}`}>▶</button>
                <div className="cr-grow"><b>{s.name}</b> <span className="cr-dim cr-small">{s.source} · {s.pool} · {s.kind.length > 40 ? 'resample' : s.kind}</span></div>
                <button className="cr-btn" onClick={() => assign(slot.slot, toRef(s))} title={`Use for ${slot.label.toLowerCase()}`}>Use for {slot.label.replace('Beat: ', '')}</button>
                {slotKey(sug) !== target && <button className="cr-btn cr-ghost" onClick={() => { setTarget(slotKey(sug)); assign(sug, toRef(s)); }} title="Where it most likely fits">{SLOTS.find((x) => x.key === slotKey(sug))!.label}?</button>}
              </li>
            ); })}
            {!list.length && <li className="cr-dim">Nothing matches.</li>}
          </ul>
        </>
      )}
    </div>
  );
}
