// The retro pack (#/retro): four one-click presets (Newsreel 1938, CRT Arcade, VHS Tape, Lofi Late Night) that set
// the look (a folof retro look with its Intensity), the filter chain (yesey, the kerek effect) and the sounds together;
// then each part on its own. maia-ui controls only; dark ground only. Reduce Motion stills every look (folof's rt()).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GlassCard, HoldPad, Knob, Note, PadGrid, PillButton, SectionHeading, Segmented, Select, StatusPill, Toggle, useComfort } from 'maia-ui';
import { CaptureMount } from '../capture/Mount';
import { RETRO_MODES, RETRO_PARAMS } from '../fx/effects/retro';
import { createRackNode, type RackNode } from '../fx/node';
import { FolofPlayer } from '../folof/player';
import { busSource } from '../folof/feed';
import { presetById, presetGraph } from '../folof/presets';
import { RETRO_NODES } from '../folof/retro';
import { DEFAULT_RETRO, RETRO_PACK, filterValues, packById, type RetroPreset } from './pack';
import { LOFI_BPM, RETRO_SOUNDS, soundById } from './sounds';
import './retro.css';

const LOOK_PRESET: Record<string, string> = { newsreel: 'retro-newsreel-1938', crt: 'retro-crt-arcade', vhs: 'retro-vhs-tape', latenight: 'retro-lofi-late-night' };
const LOOK_OPTS = RETRO_NODES.map((n) => ({ value: n.kind, label: n.name }));
const MODE_OPTS = RETRO_MODES.map((m, i) => ({ value: String(i), label: m }));
const spec = (id: string) => RETRO_PARAMS.find((p) => p.id === id)!;

/** The page's audio: one channel on the bus; loops go through a one-slot kerek rack running yesey, one-shots straight. */
class RetroRig {
  ctx: AudioContext;
  rack: RackNode;
  remove: () => void;
  private chIn: AudioNode;
  /** Where the filtered loops and the one-shots meet, before the bus channel (capture listens here). */
  readonly post: GainNode;
  private loops = new Map<string, { src: AudioBufferSourceNode; gain: GainNode }>();
  private buffers = new Map<string, Promise<AudioBuffer>>();
  private worker: Worker | null = null;
  private waiting = new Map<string, (b: AudioBuffer) => void>();

  constructor(ctx: AudioContext, channel: { input: AudioNode; remove(): void }, values: Record<string, number>) {
    this.ctx = ctx; this.chIn = channel.input;
    this.post = ctx.createGain(); this.post.connect(this.chIn);
    this.rack = createRackNode(ctx, { rack: { version: 1, slots: [{ id: 'yesey', type: 'retro', on: true, mix: 1, params: values }] } });
    this.rack.clock(LOFI_BPM);
    this.rack.output.connect(this.post);
    this.remove = () => { this.stopLoops(); this.rack.dispose(); this.post.disconnect(); channel.remove(); this.worker?.terminate(); };
  }

  buffer(id: string, dry: boolean): Promise<AudioBuffer> {
    const key = `${id}:${dry ? 'dry' : 'wet'}`;
    let p = this.buffers.get(key);
    if (!p) {
      p = new Promise<AudioBuffer>((res) => {
        this.waiting.set(key, res);
        if (!this.worker) {
          this.worker = new Worker(new URL('./sound.worker.ts', import.meta.url), { type: 'module' });
          this.worker.onmessage = (e: MessageEvent<{ id: string; dry: boolean; left: Float32Array; right: Float32Array; sampleRate: number }>) => {
            const { id: got, dry: d, left, right, sampleRate } = e.data;
            const b = this.ctx.createBuffer(2, left.length, sampleRate);
            b.copyToChannel(left as Float32Array<ArrayBuffer>, 0); b.copyToChannel(right as Float32Array<ArrayBuffer>, 1);
            const k = `${got}:${d ? 'dry' : 'wet'}`; this.waiting.get(k)?.(b); this.waiting.delete(k);
          };
        }
        this.worker.postMessage({ id, dry });
      });
      this.buffers.set(key, p);
    }
    return p;
  }

  async oneShot(id: string): Promise<void> {
    void this.ctx.resume();
    const b = await this.buffer(id, false);
    const src = this.ctx.createBufferSource(); src.buffer = b;
    const g = this.ctx.createGain(); g.gain.value = 0.7;
    src.connect(g).connect(this.post); src.start();
    src.onended = () => { src.disconnect(); g.disconnect(); };
  }

  /** Start these loops through the filter (each faded in, every one started on the same beat), stop the rest. */
  async setLoops(ids: readonly string[]): Promise<void> {
    void this.ctx.resume();
    for (const [id, l] of this.loops) if (!ids.includes(id)) this.fadeOut(id, l);
    const fresh = ids.filter((id) => !this.loops.has(id));
    const bufs = await Promise.all(fresh.map((id) => this.buffer(id, !!soundById(id)?.dry)));
    const at = this.ctx.currentTime + 0.05;
    fresh.forEach((id, i) => {
      if (this.loops.has(id)) return;
      const src = this.ctx.createBufferSource(); src.buffer = bufs[i]!; src.loop = true;
      const gain = this.ctx.createGain(); gain.gain.value = 0;
      gain.gain.setTargetAtTime(id === 'projector' || id === 'tube-hum' ? 0.25 : 0.55, at, 0.25);
      src.connect(gain).connect(this.rack.input); src.start(at);
      this.loops.set(id, { src, gain });
    });
  }

  private fadeOut(id: string, l: { src: AudioBufferSourceNode; gain: GainNode }): void {
    const t = this.ctx.currentTime;
    l.gain.gain.setTargetAtTime(0, t, 0.15);
    try { l.src.stop(t + 0.8); } catch { /* stopped */ }
    this.loops.delete(id);
  }
  stopLoops(): void { for (const [id, l] of [...this.loops]) this.fadeOut(id, l); }
}

export default function RetroPage() {
  const { state: comfort } = useComfort();
  const canvas = useRef<HTMLCanvasElement>(null);
  const player = useRef<FolofPlayer | null>(null);
  const rig = useRef<RetroRig | null>(null);
  const [presetId, setPresetId] = useState(DEFAULT_RETRO);
  const preset = packById(presetId)!;
  const [look, setLook] = useState(presetById(preset.look)!.graph.nodes.find((n) => n.id === 'look')!.kind);
  const [intensity, setIntensity] = useState(preset.intensity);
  const [values, setValues] = useState<Record<string, number>>(filterValues(preset));
  const [filterOn, setFilterOn] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [beds, setBeds] = useState<readonly string[]>(preset.beds);
  const [glError, setGlError] = useState(false);

  // the look: a folof player on the page's own canvas
  useEffect(() => {
    if (!canvas.current) return;
    let gone = false;
    try {
      const p = new FolofPlayer(canvas.current, { graph: presetGraph(LOOK_PRESET[look]!)!, strength: presetById(LOOK_PRESET[look]!)!.strength });
      player.current = p; p.start();
      setLookAmount(p, intensity);
      void busSource().then((src) => { if (gone) src?.dispose?.(); else p.setSource(src); });
    } catch { setGlError(true); }
    return () => { gone = true; player.current?.dispose(); player.current = null; };
  }, [look]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (player.current) setLookAmount(player.current, intensity); }, [intensity]);

  useEffect(() => () => { rig.current?.remove(); rig.current = null; }, []);

  const ensureRig = useCallback(async (): Promise<RetroRig> => {
    if (rig.current) return rig.current;
    const { routing } = await import('../bus');
    const r = routing();
    const ch = r.channel('retro', { name: 'Retro pack', source: 'other' });
    rig.current = new RetroRig(r.ctx as AudioContext, ch, values);
    return rig.current;
  }, [values]);

  const setParam = useCallback((id: string, v: number) => {
    setValues((o) => ({ ...o, [id]: v }));
    rig.current?.rack.setParam('yesey', id, v);
  }, []);

  const choose = useCallback(async (p: RetroPreset) => {
    setPresetId(p.id);
    const g = presetById(p.look)!.graph.nodes.find((n) => n.id === 'look')!;
    setLook(g.kind); setIntensity(p.intensity);
    const v = filterValues(p); setValues(v);
    setBeds(p.beds);
    const r = await ensureRig();
    for (const [id, x] of Object.entries(v)) r.rack.setParam('yesey', id, x);
    r.rack.setOn('yesey', true); setFilterOn(true);
    void r.setLoops(p.beds); setPlaying(true);
    if (p.stinger) void r.oneShot(p.stinger);
  }, [ensureRig]);

  const togglePlay = useCallback(async () => {
    const r = await ensureRig();
    if (playing) { r.stopLoops(); setPlaying(false); } else { void r.setLoops(beds); setPlaying(true); }
  }, [ensureRig, playing, beds]);

  const loopOpts = useMemo(() => RETRO_SOUNDS.filter((s) => s.loop), []);
  const toggleBed = useCallback(async (id: string) => {
    const next = beds.includes(id) ? beds.filter((b) => b !== id) : [...beds, id];
    setBeds(next);
    if (playing) void (await ensureRig()).setLoops(next);
  }, [beds, playing, ensureRig]);

  const pads = [...preset.pads, ...RETRO_SOUNDS.filter((s) => !s.loop && !preset.pads.includes(s.id)).map((s) => s.id)];
  const mode = Math.round(values.mode ?? 5);
  const amountLabel = RETRO_MODES[mode] === 'Lofi' ? 'Lofi' : 'Amount';

  return (
    <div className="retro-page">
      <header className="retro-head">
        <SectionHeading title="Retro pack" meta="looks, yesey filters, sounds" />
        <p className="retro-line">Old-time newsreels, CRT tubes, worn VHS and late-night lofi. Pick a preset to set the look, the filter chain and the sounds at once, then change any part.</p>
      </header>

      <div className="retro-presets" role="group" aria-label="Retro presets">
        {RETRO_PACK.map((p) => (
          <PillButton key={p.id} pressed={p.id === presetId} onClick={() => void choose(p)} title={p.line}>{p.name}</PillButton>
        ))}
      </div>
      <p className="retro-dim">{preset.line}</p>

      <div className="retro-stage">
        <canvas ref={canvas} className="retro-canvas" aria-label={`${RETRO_NODES.find((n) => n.kind === look)?.name} look`} />
        {glError && <p className="retro-dim retro-over">This browser has no WebGL2, so the look can't be drawn here. The sounds and the filter still work.</p>}
        {comfort.reduceMotion && <span className="retro-badge"><StatusPill on>Still: Reduce Motion is on</StatusPill></span>}
      </div>

      <div className="retro-grid">
        <GlassCard variant="panel">
          <SectionHeading title="Look" />
          <Select label="Look" value={look} options={LOOK_OPTS} onChange={(k) => setLook(k)} />
          <div className="retro-knobs">
            <Knob label="Intensity" value={intensity} min={0} max={1} step={0.01} defaultValue={0.8} display={`${Math.round(intensity * 100)}%`} onChange={setIntensity} />
          </div>
          <Note>{RETRO_NODES.find((n) => n.kind === look)?.line}</Note>
        </GlassCard>

        <GlassCard variant="panel">
          <SectionHeading title="Filter: yesey" />
          <Segmented label="Character" value={String(mode)} options={MODE_OPTS} onChange={(v) => setParam('mode', Number(v))} />
          <div className="retro-knobs">
            {(['amount', 'tone', 'noise', 'wobble', 'drive'] as const).map((id) => {
              const s = spec(id), v = values[id] ?? s.default;
              return <Knob key={id} label={id === 'amount' ? amountLabel : s.label} value={v} min={s.min} max={s.max} step={s.step} defaultValue={s.default} display={id === 'tone' ? (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2)) : id === 'amount' ? `${Math.round(v * 100)}%` : `${v.toFixed(2)}×`} onChange={(x) => setParam(id, x)} />;
            })}
          </div>
          <Toggle label="Filter on" description="Off lets the loops through clean." checked={filterOn} onChange={(on) => { setFilterOn(on); rig.current?.rack.setOn('yesey', on); }} />
          <Note>Put yesey on any channel or the master from its pop (⌘K, "yesey retro pop").</Note>
        </GlassCard>

        <GlassCard variant="panel">
          <SectionHeading title="Sounds" meta="synthesised here, no samples" />
          <div className="retro-row">
            <PillButton pressed={playing} onClick={() => void togglePlay()}>{playing ? 'Stop loops' : 'Play loops'}</PillButton>
            <span className="retro-dim">Loops play through the filter at {LOFI_BPM} BPM.</span>
          </div>
          <div className="retro-beds" role="group" aria-label="Loops">
            {loopOpts.map((s) => <Toggle key={s.id} label={s.name} description={s.line} checked={beds.includes(s.id)} onChange={() => void toggleBed(s.id)} />)}
          </div>
          <PadGrid columns={3} label="One-shots">
            {pads.map((id) => {
              const s = soundById(id)!;
              return <HoldPad key={id} label={s.name} hint={s.loop ? 'loop' : 'one-shot'} onHold={(down) => { if (down) void ensureRig().then((r) => r.oneShot(id)); }} />;
            })}
          </PadGrid>
        </GlassCard>
      </div>
      <CaptureMount tool="retro" name="Retro pack" nodes={() => rig.current?.post ?? []} />
    </div>
  );
}

function setLookAmount(p: FolofPlayer, v: number): void {
  const node = p.runner.getGraph()?.nodes.find((n) => n.id === 'look');
  if (node) node.params.amount = v;
}
