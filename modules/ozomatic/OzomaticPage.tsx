// Ozomatic (#/ozomatic): mix Holo looks, folof presets and Unsplash stills with motion hosts and image effects.
import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type KeyboardEvent } from 'react';
import { list as arsenalList } from 'holo-arsenal';
import { EmptyState, GlassCard, Note, PillButton, SearchField, SectionHeading, Select, Slider, Toggle, useComfort } from 'maia-ui';
import { audioUrl } from '../../src/api';
import { bus } from '../audio';
import { FolofLayer } from '../folof/FolofLayer';
import { PRESETS } from '../folof/presets';
import { blendModeFor, drawStill } from './compose';
import { EFFECT_KINDS, EFFECT_LINES, MIRROR_AXES, type EffectKind } from './effects';
import { defaultStacks, pickFolof, pickLooks } from './inventory';
import { MOTOR_KINDS } from './motors';
import {
  activeLayers, addLayer, BLENDS, emptyStack, layer, layerOpacity, layerTransform, removeLayer, reorderLayer, setCut, setLayerEffect, setLayerMotor, type Blend, type Stack,
} from './stack';
import { creditParts, CURATED_QUERIES, type PhotoCredit } from './unsplash';
import './ozomatic.css';

/** Staging amen break — demo track for the Ozomatic page (starfield project). */
const DEMO_AMEN = 'Staging/Sounds/stg-0002 amen 170.wav';

const BLEND_OPTS = BLENDS.map((b) => ({ value: b, label: b }));
const EFFECT_OPTS = EFFECT_KINDS.map((e) => ({ value: e, label: e }));
const MOTOR_OPTS = [{ value: '', label: 'No motor' }, ...MOTOR_KINDS.map((k) => ({ value: `${k}-host`, label: `${k} host` }))];

export default function OzomaticPage() {
  const { state: comfort } = useComfort();
  const reduceMotion = comfort.reduceMotion;
  const looks = useMemo(() => pickLooks(arsenalList().map((d) => ({ id: d.id, name: d.name, family: d.family }))), []);
  const folof = useMemo(() => pickFolof(PRESETS.map((p) => ({ id: p.id, name: p.name }))), []);
  const starters = useMemo(() => defaultStacks(looks, folof), [looks, folof]);
  const [stack, setStack] = useState<Stack>(() => starters[0] ?? emptyStack());
  const [query, setQuery] = useState<string>(CURATED_QUERIES[0]);
  const [photos, setPhotos] = useState<PhotoCredit[]>([]);
  const [searchNote, setSearchNote] = useState('Search Unsplash (needs UNSPLASH_ACCESS_KEY on the server).');
  const [busy, setBusy] = useState(false);
  const [demoPlaying, setDemoPlaying] = useState(() => bus.playing);
  const [demoNote, setDemoNote] = useState('');

  useEffect(() => bus.subscribe(() => setDemoPlaying(bus.playing)), []);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const images = useRef(new Map<string, HTMLImageElement>());
  const t0 = useRef(performance.now());

  const live = activeLayers(stack);
  const baseFolof = live.find((l) => l.kind === 'folof');
  const baseLook = live.find((l) => l.kind === 'look');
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
          ? 'Set UNSPLASH_ACCESS_KEY (or OZO_UNSPLASH_ACCESS_KEY) in the environment. See modules/ozomatic/README.md.'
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
    setStack((s) => addLayer(s, layer({
      kind: 'image', ref: p.id, label: p.alt || p.photographer, url: p.url, credit: p,
      blend: 'screen', opacity: 0.75, effect: { kind: 'mirror', amount: 2 }, motorId: 'scroll-host',
    })));
  }

  function onDrop(file: File) {
    if (!file.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file);
    setStack((s) => addLayer(s, layer({ kind: 'image', ref: file.name, label: file.name, url, blend: 'stack', effect: { kind: 'tile', amount: 3 }, motorId: 'spin-host' })));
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

  return (
    <div className="ozo-matic">
      <header>
        <h1>Ozomatic</h1>
        <p className="ozo-matic-line">Layer Holo looks and folof presets with stills, motion hosts, and mirror / kaleido / tile folds. Unsplash always shows the photographer.</p>
      </header>

      <div className="ozo-matic-row">
        {starters.map((s) => (
          <PillButton key={s.id} onClick={() => setStack({ ...s, layers: s.layers.map((l) => ({ ...l })), motors: s.motors.map((m) => ({ ...m })) })}>{s.name}</PillButton>
        ))}
        <PillButton onClick={() => setStack(emptyStack())}>Empty stack</PillButton>
      </div>

      <div className="ozo-matic-row ozo-matic-demo">
        <PillButton
          onClick={() => {
            bus.startBeat(140);
            setDemoNote('Test beat 140 — kick, hats, saw stab (lab generator).');
          }}
        >
          Demo beat 140
        </PillButton>
        <PillButton
          onClick={() => {
            void bus.play(audioUrl(DEMO_AMEN), 'amen 170').then(
              () => setDemoNote('Amen break · Staging/Sounds/stg-0002 · 170 BPM'),
              (err) => setDemoNote(err instanceof Error ? err.message : 'Could not play amen'),
            );
          }}
        >
          Demo amen
        </PillButton>
        <PillButton
          onClick={() => {
            bus.pause();
            setDemoNote('');
          }}
        >
          {demoPlaying ? 'Stop demo' : 'Stop'}
        </PillButton>
        <span className="ozo-matic-note">{demoNote || (demoPlaying ? `Playing · ${bus.title || 'audio'}` : 'Demo audio drives folof / Holo when those layers are on.')}</span>
      </div>

      <div className="ozo-matic-grid">
        <div className="ozo-matic-panel">
          <div className="ozo-matic-stage-wrap" aria-label="Ozomatic stage">
            {baseFolof && <FolofLayer className="ozo-matic-folof" preset={baseFolof.ref} strength={0.65} label={baseFolof.label} />}
            <canvas ref={canvasRef} aria-label="Ozomatic still layers" />
            <div className="ozo-matic-credit">
              {credits.length === 0 && (
                <span>{baseLook ? `Look · ${baseLook.label}` : baseFolof ? `folof · ${baseFolof.label}` : 'Add a look, folof preset, or Unsplash still.'}</span>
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
          {baseLook && (
            <Note>
              Base Holo look on this stack: <strong>{baseLook.label}</strong> (<code>{baseLook.ref}</code>). fold-churn, fold-nebula and fold-ribbon appear when the linked arsenal includes them.
            </Note>
          )}
          {comfort.reduceMotion && <Note>Reduce Motion is on — motion hosts hold still.</Note>}
        </div>

        <div className="ozo-matic-panel">
          <GlassCard>
            <SectionHeading title="Unsplash" meta="photographer credit on every still" />
            <form className="ozo-matic-row" onSubmit={onSearchSubmit} onKeyDown={onSearchKey}>
              <SearchField label="Search photos" value={query} onChange={setQuery} placeholder="neon lights night" />
              <PillButton type="submit" disabled={busy}>{busy ? 'Searching…' : 'Search'}</PillButton>
            </form>
            <div className="ozo-matic-row">
              {CURATED_QUERIES.slice(0, 4).map((q) => (
                <PillButton key={q} onClick={() => { setQuery(q); void search(q); }}>{q}</PillButton>
              ))}
            </div>
            <p className="ozo-matic-note">{searchNote}</p>
            {photos.length === 0
              ? <EmptyState title="No stills yet">Search Unsplash or drop a local image onto the layer list.</EmptyState>
              : (
                <div className="ozo-matic-photos">
                  {photos.map((p) => (
                    <button key={p.id} type="button" onClick={() => addPhoto(p)} title={creditParts(p).line}>
                      <img src={p.thumb} alt={p.alt || p.photographer} loading="lazy" />
                      <span>{p.photographer}</span>
                    </button>
                  ))}
                </div>
              )}
          </GlassCard>

          <GlassCard>
            <SectionHeading title="Add a look or folof" />
            <div className="ozo-matic-row">
              <Select
                label="Holo look"
                value=""
                options={[{ value: '', label: 'Pick a look…' }, ...looks.map((l) => ({ value: l.id, label: l.name }))]}
                onChange={(id) => {
                  if (!id) return;
                  const hit = looks.find((l) => l.id === id);
                  if (hit) setStack((s) => addLayer(s, layer({ kind: 'look', ref: hit.id, label: hit.name, blend: 'stack' })));
                }}
              />
              <Select
                label="folof preset"
                value=""
                options={[{ value: '', label: 'Pick folof…' }, ...folof.map((l) => ({ value: l.id, label: l.name }))]}
                onChange={(id) => {
                  if (!id) return;
                  const hit = folof.find((l) => l.id === id);
                  if (hit) setStack((s) => addLayer(s, layer({ kind: 'folof', ref: hit.id, label: hit.name, blend: 'mix', opacity: 0.7, motorId: 'orbit-host' })));
                }}
              />
            </div>
          </GlassCard>
        </div>
      </div>

      <div onDragOver={onDragOver} onDrop={onFileDrop}>
        <GlassCard>
          <SectionHeading title="Layers" meta="blend, cut, effects, motion hosts — drop a local image" />
          <div className="ozo-matic-layers">
            {stack.layers.length === 0 && <EmptyState title="Empty stack">Add a look, folof preset, or Unsplash still.</EmptyState>}
            {stack.layers.map((l) => (
              <div className="ozo-matic-layer" key={l.id}>
                <header>
                  <strong>{l.label}</strong>
                  <span className="ozo-matic-note">{l.kind} · {l.ref}</span>
                  <Toggle label="On" checked={l.on} onChange={(on) => setStack((s) => ({ ...s, layers: s.layers.map((x) => x.id === l.id ? { ...x, on } : x) }))} />
                </header>
                <div className="ozo-matic-row">
                  <Select label="Blend" value={l.blend} options={BLEND_OPTS} onChange={(blend) => setStack((s) => ({ ...s, layers: s.layers.map((x) => x.id === l.id ? { ...x, blend: blend as Blend } : x) }))} />
                  <Select
                    label="Effect"
                    value={l.effect.kind}
                    options={EFFECT_OPTS}
                    onChange={(kind) => setStack((s) => setLayerEffect(s, l.id, kind as EffectKind, kind === 'mirror' ? 2 : kind === 'tile' ? 4 : 6))}
                  />
                  <Select label="Motor" value={l.motorId ?? ''} options={MOTOR_OPTS} onChange={(id) => setStack((s) => setLayerMotor(s, l.id, id || null))} />
                  <Slider label="Opacity" value={l.opacity} min={0} max={1} step={0.01} onChange={(opacity) => setStack((s) => ({ ...s, layers: s.layers.map((x) => x.id === l.id ? { ...x, opacity } : x) }))} />
                  {(l.effect.kind === 'kaleido' || l.effect.kind === 'tile') && (
                    <Slider
                      label={l.effect.kind === 'tile' ? 'Repeats' : 'Wedges'}
                      value={l.effect.amount}
                      min={l.effect.kind === 'tile' ? 1 : 2}
                      max={l.effect.kind === 'tile' ? 12 : 16}
                      step={1}
                      onChange={(amount) => setStack((s) => setLayerEffect(s, l.id, l.effect.kind, amount))}
                    />
                  )}
                  {l.effect.kind === 'mirror' && (
                    <Select
                      label="Axis"
                      value={String(l.effect.amount) as '0' | '1' | '2'}
                      options={MIRROR_AXES.map((a, i) => ({ value: String(i) as '0' | '1' | '2', label: a }))}
                      onChange={(v) => setStack((s) => setLayerEffect(s, l.id, 'mirror', Number(v)))}
                    />
                  )}
                </div>
                <p className="ozo-matic-note">{EFFECT_LINES[l.effect.kind]}{l.credit ? ` · ${creditParts(l.credit).line}` : ''}</p>
                <div className="ozo-matic-row">
                  <PillButton onClick={() => setStack((s) => setCut(s, stack.cutId === l.id ? null : l.id))}>Cut solo</PillButton>
                  <PillButton onClick={() => setStack((s) => reorderLayer(s, l.id, -1))}>Up</PillButton>
                  <PillButton onClick={() => setStack((s) => reorderLayer(s, l.id, 1))}>Down</PillButton>
                  <PillButton danger onClick={() => setStack((s) => removeLayer(s, l.id))}>Remove</PillButton>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
