// dusud's own panel: where the grains come from (an approved Pool sound, the live input, or another engine) and the
// grain scope. Every control is maia-ui's; the scope is a canvas in maia-ui's ScopeFrame. With Reduce Motion on, the
// scope redraws twice a second with no trails; otherwise about 15 times a second with a short fade.
import '../../../src/sharedFlag';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Checkbox, NumberField, PaneGroup, PickList, PillButton, ScopeFrame, ScrollArea, SearchField, Segmented, Select, useReducedMotion } from 'maia-ui';
import { noteName } from '../sampler/dsp';
import { type PoolItem, search } from '../sampler/kit';
import { FEED_ENGINES, type GranularEngine, type SourceKind } from './engine';
import './granular.css';

const API = '/api/sampler';

/** Counts notes per Pool sound and sends them to lupul's plays log every few seconds, so credits see them. */
function usePlayLog(engine: GranularEngine) {
  const counts = useRef(new Map<string, number>());
  useEffect(() => {
    engine.onPlay = (id) => counts.current.set(id, (counts.current.get(id) ?? 0) + 1);
    const flush = () => {
      if (!counts.current.size) return;
      const plays = [...counts.current].map(([id, count]) => ({ id, count }));
      counts.current.clear();
      void fetch(`${API}/plays`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ plays, kit: 'dusud' }) }).catch(() => {});
    };
    const t = setInterval(flush, 5000);
    window.addEventListener('pagehide', flush);
    return () => { clearInterval(t); window.removeEventListener('pagehide', flush); flush(); engine.onPlay = null; };
  }, [engine]);
}

function GrainScope({ engine, values }: { engine: GranularEngine; values: Record<string, number> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const vals = useRef(values); vals.current = values;
  useEffect(() => {
    engine.setScope(true);
    let raf = 0, last = 0;
    const every = reduced ? 500 : 66;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - last < every || document.hidden) return;
      last = now;
      const c = ref.current, g = c?.getContext('2d');
      if (!c || !g) return;
      const dpr = devicePixelRatio, w = c.clientWidth * dpr, h = c.clientHeight * dpr;
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const css = getComputedStyle(c);
      const ink = css.getPropertyValue('--ink').trim() || '#ddd', accent = css.getPropertyValue('--accent').trim() || '#8fb3ff';
      // Trails: a short fade of the last frame, or a clean redraw with Reduce Motion.
      g.globalCompositeOperation = 'source-over';
      if (reduced) g.clearRect(0, 0, w, h);
      else { g.globalCompositeOperation = 'destination-out'; g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'source-over'; }
      const s = engine.source.kind === 'pool' ? engine.sound(engine.source.id) : undefined;
      if (s) {
        g.fillStyle = ink; g.globalAlpha = 0.22;
        const bw = w / s.peaks.length;
        for (let i = 0; i < s.peaks.length; i++) { const p = s.peaks[i]! * h * 0.45; g.fillRect(i * bw, h / 2 - p, Math.max(1, bw), p * 2); }
      }
      // The play head.
      const v = vals.current;
      g.globalAlpha = 0.6; g.fillStyle = accent;
      const hx = (engine.source.kind === 'pool' ? v.pos! : 1 - v.pos!) * w;
      g.fillRect(hx - dpr, 0, 2 * dpr, h);
      // Grains: across by where they read, up by pitch (+/-24 st), size and brightness by their window now.
      const pts = engine.grains();
      for (let i = 0; i + 3 < pts.length; i += 4) {
        const x = pts[i]! * w, y = h / 2 - (Math.max(-24, Math.min(24, pts[i + 1]!)) / 24) * h * 0.42, lv = pts[i + 3]!;
        g.globalAlpha = 0.25 + 0.75 * lv;
        g.beginPath(); g.arc(x, y, (1.5 + 3.5 * lv) * dpr, 0, Math.PI * 2); g.fill();
      }
      g.globalAlpha = 1;
    };
    raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); engine.setScope(false); };
  }, [engine, reduced]);
  const s = engine.source;
  const what = s.kind === 'pool' ? `${s.id} · root ${noteName(engine.sound(s.id)?.root ?? 60)}` : s.kind === 'live' ? 'Live input (memory only, not recorded)' : s.kind === 'engine' ? `Fed by ${FEED_ENGINES[engine.feedEngine ?? 0]?.label ?? 'an engine'}` : 'No source yet';
  return <ScopeFrame canvasRef={ref} height={140} label={`${what}${values.freeze ? ' · frozen' : ''}`} />;
}

export function GranularPanel({ engine, values }: { engine: GranularEngine; values: Record<string, number> }) {
  const [kind, setKind] = useState<Exclude<SourceKind, 'none'>>(engine.source.kind === 'none' ? (__OZO_SHARED__ ? 'live' : 'pool') : engine.source.kind);
  const [staged, setStaged] = useState(false);
  const [items, setItems] = useState<PoolItem[]>([]);
  const [q, setQ] = useState('');
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [feedPick, setFeedPick] = useState('0');
  const [, bump] = useState(0);
  usePlayLog(engine);

  useEffect(() => {
    engine.onSources = () => bump((n) => n + 1);
    return () => { engine.onSources = null; engine.dispose(); };
  }, [engine]);
  useEffect(() => {
    if (__OZO_SHARED__) return; // the Pool stays on the owner's machine: the shared studio has live input and engines
    fetch(`${API}/sounds${staged ? '?staged=1' : ''}`).then((r) => r.json()).then((d: { items: PoolItem[] }) => { setItems(d.items); setError(''); })
      .catch((e) => setError(`Could not read the sound list: ${String(e)}`));
  }, [staged]);

  const shown = useMemo(() => search(items, q).slice(0, 300), [items, q]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const usePick = async () => {
    const it = byId.get(pick);
    if (!it) return;
    setBusy(`Loading ${pick}…`); setError('');
    try {
      await engine.loadUrl(pick, `${API}/audio?id=${encodeURIComponent(pick)}${pick.startsWith('stg-') ? '&staged=1' : ''}`, it.key);
      engine.usePool(pick);
      setBusy('');
    } catch (e) { setBusy(''); setError(String(e)); }
  };
  const live = async () => {
    setError('');
    if (engine.liveOpen) { engine.liveOff(); return; }
    try { await engine.liveOn(); } catch (e) { setError(`Live input not opened: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const feed = async () => {
    setError('');
    if (engine.feedEngine !== null) { engine.stopFeed(); return; }
    setBusy('Starting the feed engine…');
    try { await engine.startFeed(Number(feedPick)); setBusy(''); } catch (e) { setBusy(''); setError(String(e)); }
  };

  const cur = engine.source;
  const snd = cur.kind === 'pool' ? engine.sound(cur.id) : undefined;

  return (
    <div className="gr">
      <GrainScope engine={engine} values={values} />
      <PaneGroup title="Source">
        <div className="gr-bar">
          <Segmented label="Source" value={kind} onChange={setKind}
            options={[...(__OZO_SHARED__ ? [] : [{ value: 'pool' as const, label: 'Pool sound' }]), { value: 'live' as const, label: 'Live input' }, { value: 'engine' as const, label: 'Another engine' }]} />
          <span className="syn-dim">{busy || error}</span>
        </div>
        {kind === 'pool' && (
          <>
            <div className="gr-bar">
              <SearchField value={q} onChange={setQ} placeholder="Search id, name, tags" label="Search the Pool" />
              <Checkbox label="Include staged (not approved)" checked={staged} onChange={setStaged} description="Off by default. Staged items show their stg id." />
            </div>
            <ScrollArea label="Sounds" maxHeight={200}>
              <PickList label="Sounds" value={pick} onPick={setPick} empty={error || (items.length ? 'Nothing matches.' : 'No approved sounds listed.')}
                items={shown.map((it) => ({
                  id: it.id, text: `${it.id} ${it.name}`, label: <span>{it.name}</span>,
                  meta: <span className="gr-meta">{it.approved ? it.id : <Badge tone="warn">{it.id} not approved</Badge>} · {it.kind}{it.key ? ` · ${it.key}` : ''}</span>,
                }))} />
            </ScrollArea>
            <div className="gr-bar">
              <PillButton size="sm" disabled={!pick} onClick={() => void usePick()}>Make grains from this</PillButton>
              {snd && (
                <NumberField label={`Root ${noteName(snd.root)} (${snd.rootFrom})`} value={snd.root} min={0} max={127}
                  onChange={(n) => { engine.setRoot(snd.id, n); bump((x) => x + 1); }} />
              )}
              {snd && <span className="syn-dim">{snd.id} · {snd.seconds.toFixed(2)} s. Keys track from the root when Keys track pitch is on.</span>}
            </div>
          </>
        )}
        {kind === 'live' && (
          <div className="gr-bar">
            <PillButton size="md" pressed={engine.liveOpen} danger={engine.liveOpen} onClick={() => void live()}
              aria-label={engine.liveOpen ? 'Stop the live input' : 'Open the live input (memory only, nothing recorded)'}>
              {engine.liveOpen ? 'Stop live input' : 'Open live input'}
            </PillButton>
            {engine.liveOpen && <Badge tone="live" dot>Live, not recorded</Badge>}
            <span className="syn-dim">Grains read the last few seconds, kept in memory only and cleared when you stop. Freeze holds them.</span>
          </div>
        )}
        {kind === 'engine' && (
          <div className="gr-bar">
            <Select label="Feed engine" value={feedPick} onChange={setFeedPick} options={FEED_ENGINES.map((e, i) => ({ value: String(i), label: e.label }))} />
            <PillButton size="md" pressed={engine.feedEngine !== null} onClick={() => void feed()}>{engine.feedEngine !== null ? 'Stop feed' : 'Start feed'}</PillButton>
            <span className="syn-dim">The engine holds C3 inside dusud (not heard directly); the grains read its last few seconds.</span>
          </div>
        )}
      </PaneGroup>
    </div>
  );
}
