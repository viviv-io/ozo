import { useEffect, useRef, useState } from 'react';
import { BusCapture } from '../../modules/capture/BusCapture';
import { audioUrl, get } from '../api';
import { useRoute } from '../router';
import { Empty } from '../ui/bits';
import { PillButton, PrimaryButton, Select, Slider, TabPanel, Tabs, PageFrame, useLoad } from 'maia-ui';
import { busRouted, routing } from '../../modules/bus';
import { ConsoleView, RoutingView } from './mixer/BusViews';

interface Song { name: string; stems: string[] }
interface Ch { name: string; path: string; gain: GainNode; an: AnalyserNode; el: HTMLAudioElement }

type View = 'stems' | 'console' | 'routing';

/** The Mixer: a song's stems (Stems), the routing core's channels and buses (Console) and its matrix (Routing). */
export default function Mixer() {
  const { qs } = useRoute();
  const [view, setView] = useState<View>((qs.get('view') as View) ?? 'stems');
  return (
    <PageFrame title="Mixer" line="Stems of a song played together, and ozo’s bus: every source’s channel, group and aux buses, sends, sidechains and output devices.">
      <Tabs<View> label="Mixer view" id="mixer-view" value={view} onChange={setView}
        tabs={[{ value: 'stems', label: 'Stems' }, { value: 'console', label: 'Console' }, { value: 'routing', label: 'Routing' }]} />
      <TabPanel id="mixer-view" value="stems">{view === 'stems' && <Stems />}</TabPanel>
      <TabPanel id="mixer-view" value="console">{view === 'console' && <ConsoleView />}</TabPanel>
      <TabPanel id="mixer-view" value="routing">{view === 'routing' && <RoutingView />}</TabPanel>
      <BusCapture />
    </PageFrame>
  );
}

/** A browser mixer on a song's stems: one audio element per stem into its own gain, faders, mute, solo and meters.
 *  With the bus flag on, each stem also mounts as a channel on the routing core (its own context) instead of the
 *  speakers. */
function Stems() {
  const { qs } = useRoute();
  const { data } = useLoad(() => get<{ songs: Song[] }>('/api/songs'));
  const songs = (data?.songs ?? []).filter((s) => s.stems.length);
  const [name, setName] = useState(qs.get('song') ?? '');
  const song = songs.find((s) => s.name === name) ?? songs[0];
  const ctx = useRef<AudioContext | null>(null);
  const [chs, setChs] = useState<Ch[]>([]);
  const [vol, setVol] = useState<Record<string, number>>({}), [mute, setMute] = useState<Set<string>>(new Set()), [solo, setSolo] = useState<Set<string>>(new Set());
  const [playing, setPlaying] = useState(false);
  const meters = useRef<Record<string, HTMLElement | null>>({});
  useEffect(() => {
    if (!song) return;
    const onBus = busRouted();
    const c = onBus ? routing().ctx : ctx.current ?? (ctx.current = new AudioContext());
    ctx.current = c;
    const list = song.stems.map((p) => {
      const el = new Audio(audioUrl(p)); el.crossOrigin = 'anonymous'; el.preload = 'auto';
      const gain = c.createGain(), an = c.createAnalyser(); an.fftSize = 512;
      const name = p.split('/').pop()!.replace(/\.\w+$/, '');
      c.createMediaElementSource(el).connect(gain).connect(an).connect(onBus ? routing().channel(`stems:${name}`, { name, source: 'stems' }).input : c.destination);
      return { name, path: p, gain, an, el };
    });
    setChs(list); setPlaying(false);
    return () => list.forEach((x) => { x.el.pause(); x.el.src = ''; x.gain.disconnect(); if (onBus) routing().remove(`stems:${x.name}`); });
  }, [song?.name]);
  useEffect(() => {
    for (const ch of chs) {
      const audible = (solo.size ? solo.has(ch.path) : true) && !mute.has(ch.path);
      ch.gain.gain.setTargetAtTime(audible ? (vol[ch.path] ?? 0.8) : 0, ctx.current!.currentTime, 0.02);
    }
  }, [chs, vol, mute, solo]);
  useEffect(() => {
    let raf = 0; const buf = new Float32Array(512);
    const tick = () => { for (const ch of chs) { ch.an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; const el = meters.current[ch.path]; if (el) el.style.height = `${Math.min(100, Math.sqrt(s / buf.length) * 300)}%`; } raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [chs]);
  const toggle = async () => {
    await ctx.current?.resume();
    if (playing) chs.forEach((c) => c.el.pause());
    else { const t = chs[0]?.el.currentTime ?? 0; chs.forEach((c) => { c.el.currentTime = t; c.el.play().catch(() => {}); }); }
    setPlaying(!playing);
  };
  const flip = (set: Set<string>, p: string) => { const n = new Set(set); n.has(p) ? n.delete(p) : n.add(p); return n; };
  return (
    <>
      <p className="page-frame-line">Faders, mute and solo don’t change any file; use Song flow’s Mix to render a new mix.</p>
      <div className="row">{songs.length > 0 && <Select label="Song" layout="bare" value={song?.name ?? ''} onChange={setName} options={songs.map((s) => ({ value: s.name, label: s.name }))} />}
        <PrimaryButton disabled={!chs.length} onClick={toggle}>{playing ? 'Stop' : 'Play'}</PrimaryButton></div>
      {!songs.length && <Empty>No song has stems yet. Build one in Song flow.</Empty>}
      <div className="strips">{chs.map((c) => (
        <div key={c.path} className="strip">
          <div className="row" style={{ gap: 6 }}>
            <div className="meter"><i ref={(el) => { meters.current[c.path] = el; }} /></div>
            <Slider label={`${c.name} level`} hideLabel orientation="vertical" min={0} max={1.2} step={0.01} defaultValue={0.8} value={vol[c.path] ?? 0.8} display={`${Math.round(20 * Math.log10(Math.max(0.001, vol[c.path] ?? 0.8)))} dB`} onChange={(v) => setVol({ ...vol, [c.path]: v })} />
          </div>
          <small className="mono">{Math.round(20 * Math.log10(Math.max(0.001, vol[c.path] ?? 0.8)))} dB</small>
          <div className="row" style={{ gap: 4 }}>
            <PillButton size="sm" pressed={mute.has(c.path)} onClick={() => setMute(flip(mute, c.path))} aria-label={`Mute ${c.name}`} title={`Mute ${c.name}`}>M</PillButton>
            <PillButton size="sm" pressed={solo.has(c.path)} onClick={() => setSolo(flip(solo, c.path))} aria-label={`Solo ${c.name}`} title={`Solo ${c.name}`}>S</PillButton>
          </div>
          <div className="name">{c.name}</div>
        </div>
      ))}</div>
    </>
  );
}
