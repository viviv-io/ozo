// Ozomatic (#/ozomatic): mix Holo looks, folof presets and Unsplash stills with motion hosts and image effects.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent } from 'react';
import { list as arsenalList } from 'holo-arsenal';
import { EmptyState, Note, PillButton, SearchField, Select, Slider, Toggle, useComfort } from 'maia-ui';
import { audioUrl } from '../../src/api';
import { bus } from '../audio';
import { FolofLayer } from '../folof/FolofLayer';
import { PRESETS } from '../folof/presets';
import { blendModeFor, drawStill } from './compose';
import { EFFECT_KINDS, EFFECT_LINES, MIRROR_AXES, type EffectKind } from './effects';
import { defaultStacks, pickFolof, pickLooks } from './inventory';
import { LookLayer } from './LookLayer';
import { MOTOR_KINDS } from './motors';
import {
  activeLayers, addLayer, BLENDS, emptyStack, layer, layerOpacity, layerTransform, removeLayer, reorderLayer, setCut, setLayerEffect, setLayerMotor, type Blend, type Layer, type Stack,
} from './stack';
import { BeatMosaic } from './BeatMosaic';
import { armCutShow, disarmCutShow, emptyCutShow, stepCutShow, type CutShowState } from './cutShow';
import { loadGenerateIndex, releaseInfiniteSongDrive, songPlaying, toggleInfiniteSong } from './infiniteSong';
import { creditParts, CURATED_QUERIES, type PhotoCredit } from './unsplash';
import { holoSignalNow } from '../../src/ui/holoSignal';
import './ozomatic.css';

/** Staging amen break — demo track for the Ozomatic page (starfield project). */
const DEMO_AMEN = 'Staging/Sounds/stg-0002 amen 170.wav';

const BLEND_OPTS = BLENDS.map((b) => ({ value: b, label: b }));
const EFFECT_OPTS = EFFECT_KINDS.map((e) => ({ value: e, label: e }));
const MOTOR_OPTS = [{ value: '', label: '—' }, ...MOTOR_KINDS.map((k) => ({ value: `${k}-host`, label: k }))];
const MIME = 'application/x-ozo-matic-layer';

export default function OzomaticPage() {
  const { state: comfort } = useComfort();
  const reduceMotion = comfort.reduceMotion;
  const looks = useMemo(() => pickLooks(arsenalList().map((d) => ({ id: d.id, name: d.name, family: d.family }))), []);
  const folof = useMemo(() => pickFolof(PRESETS.map((p) => ({ id: p.id, name: p.name }))), []);
  const starters = useMemo(() => defaultStacks(looks, folof), [looks, folof]);
  const [stack, setStack] = useState<Stack>(() => starters[0] ?? emptyStack());
  const [sel, setSel] = useState<string | null>(null);
  const [query, setQuery] = useState<string>(CURATED_QUERIES[0]);
  const [photos, setPhotos] = useState<PhotoCredit[]>([]);
  const [searchNote, setSearchNote] = useState('Unsplash is optional — looks and folof work without a key.');
  const [busy, setBusy] = useState(false);
  const [demoPlaying, setDemoPlaying] = useState(() => bus.playing);
  const [demoNote, setDemoNote] = useState('');
  const [dragId, setDragId] = useState<string | null>(null);
  const [songOn, setSongOn] = useState(() => songPlaying());
  const [songBusy, setSongBusy] = useState(false);
  const [songReady, setSongReady] = useState(false);
  const [songError, setSongError] = useState('');
  const [stageMode, setStageMode] = useState<'stack' | 'mosaic'>('mosaic');
  const [autoCut, setAutoCut] = useState(true);
  const [cutShow, setCutShow] = useState<CutShowState>(() => emptyCutShow());
  const cutRef = useRef(cutShow);
  cutRef.current = cutShow;
  const stackRef = useRef(stack);
  stackRef.current = stack;
  const stageModeRef = useRef(stageMode);
  stageModeRef.current = stageMode;

  useEffect(() => bus.subscribe(() => setDemoPlaying(bus.playing)), []);
  useEffect(() => {
    void loadGenerateIndex().then(
      () => { setSongReady(true); setSongOn(songPlaying()); },
      (e) => setSongError(e instanceof Error ? e.message : 'Generate index unavailable'),
    );
    return () => { releaseInfiniteSongDrive(); };
  }, []);
  useEffect(() => {
    if (sel && !stack.layers.some((l) => l.id === sel)) setSel(stack.layers[0]?.id ?? null);
    else if (!sel && stack.layers[0]) setSel(stack.layers[0].id);
  }, [stack, sel]);

  const armCuts = useCallback(() => {
    if (!autoCut) return;
    setStack((s) => {
      const { show, stack: next } = armCutShow(cutRef.current, s);
      setCutShow(show);
      if (show.slots[0]) setSel(show.slots[0]);
      return next;
    });
  }, [autoCut]);

  /** Music may drive Beat mosaic or the layer stack — never tear mosaic down just because sound started. */
  const onMusicStart = useCallback(() => {
    if (stageModeRef.current === 'stack') armCuts();
  }, [armCuts]);

  // Beat-synced auto cut / stutter / split while music plays (layer stack).
  useEffect(() => {
    const playing = songOn || demoPlaying;
    if (!playing || !autoCut || stageMode !== 'stack') {
      if (!playing) setCutShow((c) => disarmCutShow(c));
      return;
    }
    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const sig = holoSignalNow();
      const { show, stack: next } = stepCutShow(cutRef.current, stackRef.current, {
        onset: sig.onset, level: sig.level, playing: true, dt, reduceMotion,
      });
      if (show !== cutRef.current) setCutShow(show);
      if (next !== stackRef.current) {
        setStack(next);
        const focus = show.slots[show.focus] ?? show.slots[0];
        if (focus) setSel(focus);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [songOn, demoPlaying, autoCut, stageMode, reduceMotion]);

  async function onInfiniteSong() {
    if (songBusy) return;
    setSongBusy(true);
    setSongError('');
    try {
      const r = await toggleInfiniteSong();
      setSongOn(r.playing);
      setDemoNote(r.note);
      setDemoPlaying(bus.playing || r.playing);
      if (r.playing) onMusicStart();
    } catch (e) {
      setSongError(e instanceof Error ? e.message : 'Could not start the song');
      setSongOn(songPlaying());
    } finally {
      setSongBusy(false);
    }
  }

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const images = useRef(new Map<string, HTMLImageElement>());
  const t0 = useRef(performance.now());

  const live = activeLayers(stack);
  const selected = stack.layers.find((l) => l.id === sel) ?? null;
  // Stage hosts one look + one folof at a time: prefer the selected strip when it is that kind and on.
  const baseLook = (selected?.kind === 'look' && selected.on ? selected : null) ?? live.find((l) => l.kind === 'look') ?? null;
  const baseFolof = (selected?.kind === 'folof' && selected.on ? selected : null) ?? live.find((l) => l.kind === 'folof') ?? null;
  const credits = live.filter((l) => l.credit).map((l) => l.credit!);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = canvas.clientWidth || 960, h = canvas.clientHeight || 540;
        if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
          canvas.width = Math.floor(w * dpr); canvas.height = Math.floor(h * dpr);
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, w, h);
          const t = reduceMotion ? 0 : (performance.now() - t0.current) / 1000;
          for (const l of activeLayers(stack)) {
            if (l.kind !== 'image' || !l.url) continue;
            let img = images.current.get(l.url);
            if (!img) {
              img = new Image();
              img.crossOrigin = 'anonymous';
              img.src = l.url;
              images.current.set(l.url, img);
            }
            if (!img.complete || img.naturalWidth < 2) continue;
            ctx.save();
            ctx.globalCompositeOperation = blendModeFor(l.blend);
            const xf = reduceMotion ? { rotate: 0, tx: 0, ty: 0, scale: 1, opacityMul: 1 } : layerTransform(stack, l, t);
            drawStill(ctx, img, { w, h }, l.effect, xf, layerOpacity(stack, l, t));
            ctx.restore();
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [stack, reduceMotion]);

  async function search(q = query) {
    setBusy(true);
    try {
      const r = await fetch(`/api/ozomatic/unsplash?q=${encodeURIComponent(q)}&n=12`);
      const data = await r.json() as { ok?: boolean; photos?: PhotoCredit[]; error?: string; needKey?: boolean };
      if (!data.ok) {
        setPhotos([]);
        setSearchNote(data.needKey
          ? 'No Unsplash key — drop a local image onto the mixer, or stick to looks / folof.'
          : (data.error ?? 'Search failed.'));
        return;
      }
      setPhotos(data.photos ?? []);
      setSearchNote(data.photos?.length ? `${data.photos.length} photos · credits stay on every layer` : 'No photos for that query.');
    } catch (e) {
      setSearchNote(e instanceof Error ? e.message : 'Search failed.');
    } finally {
      setBusy(false);
    }
  }

  function addPhoto(p: PhotoCredit) {
    void fetch('/api/ozomatic/unsplash/use', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(p) }).catch(() => undefined);
    const next = layer({
      kind: 'image', ref: p.id, label: p.alt || p.photographer, url: p.url, credit: p,
      blend: 'screen', opacity: 0.75, effect: { kind: 'mirror', amount: 2 }, motorId: 'scroll-host',
    });
    setStack((s) => addLayer(s, next));
    setSel(next.id);
  }

  function onDrop(file: File) {
    if (!file.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file);
    const next = layer({ kind: 'image', ref: file.name, label: file.name, url, blend: 'stack', effect: { kind: 'tile', amount: 3 }, motorId: 'spin-host' });
    setStack((s) => addLayer(s, next));
    setSel(next.id);
  }

  function onSearchKey(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === 'Enter') { e.preventDefault(); void search(); }
  }

  function onSearchSubmit(e: FormEvent) {
    e.preventDefault();
    void search();
  }

  function onDragOver(e: DragEvent) { e.preventDefault(); }
  function onFileDrop(e: DragEvent) {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) onDrop(f);
  }

  function patchLayer(id: string, patch: Partial<Layer>) {
    setStack((s) => ({ ...s, layers: s.layers.map((x) => x.id === id ? { ...x, ...patch } : x) }));
  }

  function onStripDragStart(e: DragEvent, id: string) {
    setDragId(id);
    e.dataTransfer.setData(MIME, id);
    e.dataTransfer.effectAllowed = 'move';
  }
  function onStripDrop(e: DragEvent, onto: string) {
    e.preventDefault();
    const from = e.dataTransfer.getData(MIME) || dragId;
    setDragId(null);
    if (!from || from === onto) return;
    setStack((s) => {
      const i = s.layers.findIndex((l) => l.id === from);
      const j = s.layers.findIndex((l) => l.id === onto);
      if (i < 0 || j < 0) return s;
      const layers = s.layers.slice();
      const [row] = layers.splice(i, 1);
      layers.splice(j, 0, row!);
      return { ...s, layers };
    });
  }

  return (
    <div className="ozo-matic">
      <header className="ozo-matic-top">
        <div className="ozo-matic-brand">
          <div className="ozo-matic-brand-row">
            <h1>Ozomatic</h1>
            <PillButton
              className="ozo-matic-infinite"
              pressed={songOn}
              disabled={!songReady || songBusy}
              onClick={() => { void onInfiniteSong(); }}
              title={songOn ? 'Stop the endless Generate song' : 'Start endless music from your library — keeps generating and drives the looks'}
            >
              {songBusy ? 'Starting…' : songOn ? 'Song on' : 'Infinite song'}
            </PillButton>
          </div>
          <p className="ozo-matic-line">Look mixer — stack Holo looks, folof, and stills. Infinite song keeps a real Generate track going.</p>
          {songError ? <p className="ozo-matic-note" role="status">{songError}</p> : null}
        </div>
        <div className="ozo-matic-top-actions">
          <PillButton size="sm" pressed={stageMode === 'mosaic'} onClick={() => setStageMode('mosaic')}>Beat mosaic</PillButton>
          <PillButton size="sm" pressed={stageMode === 'stack'} onClick={() => setStageMode('stack')}>Layer stack</PillButton>
          {starters.map((s) => (
            <PillButton key={s.id} size="sm" pressed={stack.id === s.id} onClick={() => { setStageMode('stack'); setStack({ ...s, layers: s.layers.map((l) => ({ ...l })), motors: s.motors.map((m) => ({ ...m })) }); }}>{s.name}</PillButton>
          ))}
          <PillButton size="sm" onClick={() => setStack(emptyStack())}>Empty</PillButton>
        </div>
      </header>

      <div className="ozo-matic-demo">
        <PillButton size="sm" onClick={() => {
          if (songOn) void toggleInfiniteSong().then((r) => { setSongOn(r.playing); });
          bus.startBeat(140);
          setDemoNote('Test beat 140 — drives mosaic flips / look reactivity.');
          onMusicStart();
        }}>Demo beat 140</PillButton>
        <PillButton size="sm" onClick={() => {
          if (songOn) void toggleInfiniteSong().then((r) => { setSongOn(r.playing); });
          void bus.play(audioUrl(DEMO_AMEN), 'amen 170').then(
            () => { setDemoNote('Amen break · Staging/Sounds/stg-0002 · 170 BPM'); onMusicStart(); },
            (err) => setDemoNote(err instanceof Error ? err.message : 'Could not play amen'),
          );
        }}>Demo amen</PillButton>
        <PillButton size="sm" onClick={() => {
          if (songOn) void toggleInfiniteSong().then((r) => { setSongOn(r.playing); setDemoNote(r.note); });
          else { bus.pause(); setDemoNote(''); }
          setDemoPlaying(false);
        }}>{songOn || demoPlaying ? 'Stop' : 'Stop'}</PillButton>
        <span className="ozo-matic-note">{demoNote || (songOn ? 'Infinite song playing' : demoPlaying ? `Playing · ${bus.title || 'audio'}` : 'Infinite song keeps generating; demos are short loops.')}</span>
      </div>

      {stageMode === 'mosaic' ? (
        <BeatMosaic looks={looks} />
      ) : (
      <div className="ozo-matic-desk">
        <div className="ozo-matic-stage-wrap" aria-label="Ozomatic stage">
          {baseLook && (
            <LookLayer
              lookId={baseLook.ref}
              opacity={baseLook.opacity}
              reduceMotion={reduceMotion}
              label={baseLook.label}
            />
          )}
          {baseFolof && (
            <FolofLayer
              always
              className="ozo-matic-folof"
              preset={baseFolof.ref}
              strength={0.65 * baseFolof.opacity}
              label={baseFolof.label}
            />
          )}
          <canvas ref={canvasRef} aria-label="Ozomatic still layers" />
          <div className="ozo-matic-credit">
            {credits.length === 0 && (
              <span>
                {baseLook ? `Look · ${baseLook.label}` : baseFolof ? `folof · ${baseFolof.label}` : live.some((l) => l.kind === 'image') ? 'Still layers' : 'Add a look, folof, or still on the right.'}
              </span>
            )}
            {credits.map((c) => {
              const p = creditParts(c);
              return (
                <span key={c.id}>
                  Photo by <a href={p.nameHref} target="_blank" rel="noreferrer">{p.name}</a>
                  {' '}on <a href={p.unsplashHref} target="_blank" rel="noreferrer">Unsplash</a>
                </span>
              );
            })}
          </div>
        </div>

        <aside className="ozo-matic-library" aria-label="Add layers">
          <div className="ozo-matic-lib-block">
            <h3>Drop onto mixer</h3>
            <p className="ozo-matic-note">Looks and folof attach as strips. Pick one to add.</p>
            <Select
              label="Holo look"
              value=""
              options={[{ value: '', label: 'Pick a look…' }, ...looks.map((l) => ({ value: l.id, label: l.name }))]}
              onChange={(id) => {
                if (!id) return;
                const hit = looks.find((l) => l.id === id);
                if (!hit) return;
                const next = layer({ kind: 'look', ref: hit.id, label: hit.name, blend: 'stack' });
                setStack((s) => addLayer(s, next));
                setSel(next.id);
              }}
            />
            <Select
              label="folof preset"
              value=""
              options={[{ value: '', label: 'Pick folof…' }, ...folof.map((l) => ({ value: l.id, label: l.name }))]}
              onChange={(id) => {
                if (!id) return;
                const hit = folof.find((l) => l.id === id);
                if (!hit) return;
                const next = layer({ kind: 'folof', ref: hit.id, label: hit.name, blend: 'mix', opacity: 0.7, motorId: 'orbit-host' });
                setStack((s) => addLayer(s, next));
                setSel(next.id);
              }}
            />
          </div>
          <div className="ozo-matic-lib-block">
            <h3>Stills</h3>
            <form className="ozo-matic-row" onSubmit={onSearchSubmit} onKeyDown={onSearchKey}>
              <SearchField label="Unsplash" value={query} onChange={setQuery} placeholder="neon lights night" />
              <PillButton type="submit" size="sm" disabled={busy}>{busy ? '…' : 'Search'}</PillButton>
            </form>
            <div className="ozo-matic-row">
              {CURATED_QUERIES.slice(0, 3).map((q) => (
                <PillButton key={q} size="sm" onClick={() => { setQuery(q); void search(q); }}>{q}</PillButton>
              ))}
            </div>
            <p className="ozo-matic-note">{searchNote}</p>
            {photos.length > 0 && (
              <div className="ozo-matic-photos">
                {photos.map((p) => (
                  <button key={p.id} type="button" onClick={() => addPhoto(p)} title={creditParts(p).line}>
                    <img src={p.thumb} alt={p.alt || p.photographer} loading="lazy" />
                    <span>{p.photographer}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
      )}

      {comfort.reduceMotion && <Note>Reduce Motion is on — motion hosts hold still.</Note>}

      {stageMode === 'stack' && <section className="ozo-matic-mixer" aria-label="Layer mixer" onDragOver={onDragOver} onDrop={onFileDrop}>
        <div className="ozo-matic-mixer-head">
          <h2>Mixer</h2>
          <Toggle
            label="Auto cut"
            checked={autoCut}
            onChange={(on) => {
              setAutoCut(on);
              if (on && (songOn || demoPlaying)) armCuts();
              else setCutShow((c) => disarmCutShow(c));
            }}
          />
          <span className="ozo-matic-note">
            {stack.layers.length} strip{stack.layers.length === 1 ? '' : 's'}
            {cutShow.armed ? ` · ${cutShow.mode}${cutShow.layout !== 'solo' ? `/${cutShow.layout}` : ''}` : ''}
            {' · '}beat cuts · occasional stutter / split
          </span>
        </div>
        <div className="ozo-matic-strips" role="list">
          {stack.layers.length === 0 && (
            <EmptyState title="Empty mixer">Add a look or folof from the right tray, or drop an image here.</EmptyState>
          )}
          {stack.layers.map((l) => (
            <div
              key={l.id}
              role="listitem"
              className="ozo-matic-strip"
              data-kind={l.kind}
              data-off={l.on ? undefined : ''}
              data-sel={sel === l.id ? '' : undefined}
              data-stage={baseLook?.id === l.id || baseFolof?.id === l.id ? '' : undefined}
              onDragOver={onDragOver}
              onDrop={(e) => onStripDrop(e, l.id)}
              onClick={() => setSel(l.id)}
            >
              <span
                className="ozo-matic-strip-grip"
                title="Drag to reorder"
                draggable
                onDragStart={(e) => onStripDragStart(e, l.id)}
                onClick={(e) => e.stopPropagation()}
              >⋮⋮</span>
              <span className="ozo-matic-strip-kind">{l.kind}{baseLook?.id === l.id || baseFolof?.id === l.id ? ' · stage' : ''}</span>
              <strong className="ozo-matic-strip-name" title={l.ref}>{l.label}</strong>
              <Toggle label="On" checked={l.on} onChange={(on) => patchLayer(l.id, { on })} />
              <Slider
                label="Level"
                hideLabel
                orientation="vertical"
                value={l.opacity}
                min={0}
                max={1}
                step={0.01}
                onChange={(opacity) => patchLayer(l.id, { opacity })}
              />
              <div className="ozo-matic-inserts" aria-label={`${l.label} inserts`}>
                <span className="ozo-matic-chip" title={EFFECT_LINES[l.effect.kind]}>{l.effect.kind}</span>
                <span className="ozo-matic-chip">{l.motorId ? l.motorId.replace(/-host$/, '') : 'no motor'}</span>
                <span className="ozo-matic-chip">{l.blend}</span>
              </div>
              <div className="ozo-matic-strip-ops" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                <PillButton size="sm" pressed={stack.cutId === l.id} onClick={() => setStack((s) => setCut(s, stack.cutId === l.id ? null : l.id))}>Cut</PillButton>
                <PillButton size="sm" onClick={() => setStack((s) => reorderLayer(s, l.id, -1))}>↑</PillButton>
                <PillButton size="sm" onClick={() => setStack((s) => reorderLayer(s, l.id, 1))}>↓</PillButton>
                <PillButton size="sm" danger onClick={() => setStack((s) => removeLayer(s, l.id))}>×</PillButton>
              </div>
            </div>
          ))}
        </div>

        {selected && (
          <div className="ozo-matic-inspector" data-kind={selected.kind}>
            <header>
              <strong>{selected.label}</strong>
              <span className="ozo-matic-note">{selected.kind} · {selected.ref}</span>
            </header>
            <div className="ozo-matic-row">
              <Select label="Blend" value={selected.blend} options={BLEND_OPTS} onChange={(blend) => patchLayer(selected.id, { blend: blend as Blend })} />
              <Select
                label="Effect"
                value={selected.effect.kind}
                options={EFFECT_OPTS}
                onChange={(kind) => setStack((s) => setLayerEffect(s, selected.id, kind as EffectKind, kind === 'mirror' ? 2 : kind === 'tile' ? 4 : 6))}
              />
              <Select label="Motor" value={selected.motorId ?? ''} options={MOTOR_OPTS} onChange={(id) => setStack((s) => setLayerMotor(s, selected.id, id || null))} />
              {(selected.effect.kind === 'kaleido' || selected.effect.kind === 'tile') && (
                <Slider
                  label={selected.effect.kind === 'tile' ? 'Repeats' : 'Wedges'}
                  value={selected.effect.amount}
                  min={selected.effect.kind === 'tile' ? 1 : 2}
                  max={selected.effect.kind === 'tile' ? 12 : 16}
                  step={1}
                  onChange={(amount) => setStack((s) => setLayerEffect(s, selected.id, selected.effect.kind, amount))}
                />
              )}
              {selected.effect.kind === 'mirror' && (
                <Select
                  label="Axis"
                  value={String(selected.effect.amount) as '0' | '1' | '2'}
                  options={MIRROR_AXES.map((a, i) => ({ value: String(i) as '0' | '1' | '2', label: a }))}
                  onChange={(v) => setStack((s) => setLayerEffect(s, selected.id, 'mirror', Number(v)))}
                />
              )}
            </div>
            <p className="ozo-matic-note">{EFFECT_LINES[selected.effect.kind]}{selected.credit ? ` · ${creditParts(selected.credit).line}` : ''}</p>
          </div>
        )}
      </section>}
    </div>
  );
}
