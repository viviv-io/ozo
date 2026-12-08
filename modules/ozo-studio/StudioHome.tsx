// The shared studio's home: what is here, what is not and why, and whether it works offline yet. Any address of a
// page the shared build leaves out lands here too (the shell falls back to HOME), and gets a plain note, not a broken
// page.
import { useEffect, useState } from 'react';
import { GlassCard, Note, OfflineBadge, Segmented, type OfflineState } from 'maia-ui';
import BRAND from '../../brand.json';
import '../../src/sharedFlag';
import { NOT_SHARED } from '../../src/routes';
import { routeIndex } from '../../src/routeIndex';
import { useRoute } from '../../src/router';
import { Glyph } from '../../src/ui/glyphs';
import { RadioPanel } from '../radio/RadioPanel';

/** The service worker's own precache list (vite.studio.ts writes it), so "Works offline" means every file is cached. */
const swAssets = () => fetch('/sw-assets.json').then((r) => r.json() as Promise<string[]>);

const ISLAND_LEFT_OUT = [
  'Your library, the Pool, Staging and the sample folders: they live on your Mac',
  'Song flow, the Mixer, Generate, Create, Smear and meld: they work from those libraries',
  'Live and Ableton links, streams, the station, the agents and the tool runner: they need the Mac or the network',
];

const LEFT_OUT = __OZO_ISLAND__ ? ISLAND_LEFT_OUT : [
  'Your library, the Pool, Staging, the sample folders and anything else that lives on the owner\'s computer',
  'Song flow, the Mixer, Generate, Create, Smear and meld: they work from those libraries',
  'Live and Ableton links, streams, the station, the agents and the tool runner',
];

/** The island build's own check (no service worker there: the files ship inside the app). It loads every file of
 *  /island-assets.json (vite.studio.ts writes it) from the app, one by one, and says "Works offline" only when every
 *  one answered, so the badge is measured on the device, never assumed. */
export function useIslandReady(): OfflineState {
  const [s, setS] = useState<OfflineState>({ kind: 'none' });
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const list = await (await fetch('/island-assets.json', { cache: 'no-store' })).json() as string[];
        let cached = 0;
        for (const f of list) {
          const r = await fetch(f, { cache: 'no-store' });
          if (!r.ok) return;
          await r.arrayBuffer();
          cached += 1;
          if (live) setS({ kind: 'saving', cached, total: list.length });
        }
        if (live) setS({ kind: 'ready', total: list.length });
      } catch { /* a file did not load: no badge */ }
    })();
    return () => { live = false; };
  }, []);
  return s;
}

const ISLAND_EXPLAINER = 'Every instrument, effect, visual and radio station is inside this app, and each of its files was just loaded from the device, so it works with no network, in Airplane mode and with no Mac.';

type IslandIconName = 'horizon' | 'palm';
type NativeCall = { postMessage: (m: Record<string, unknown>) => Promise<unknown> };
const native = (): NativeCall | null => (globalThis as { webkit?: { messageHandlers?: { ozoNative?: NativeCall } } }).webkit?.messageHandlers?.ozoNative ?? null;

/** ozo island's app icon (design pass ozo-island-mark: Horizon by default, Palm badge as a choice). Only inside the
 *  app (the native handler's "appIcon"); iOS swaps its alternate icon, the Mac its Dock icon. */
function IslandIconChoice() {
  const [icon, setIcon] = useState<IslandIconName | null>(null);
  useEffect(() => { native()?.postMessage({ op: 'appIcon' }).then((v) => setIcon(v === 'palm' ? 'palm' : 'horizon')).catch(() => setIcon(null)); }, []);
  if (!icon) return null;
  const pick = (v: IslandIconName) => { const was = icon; setIcon(v); native()?.postMessage({ op: 'appIcon', set: v }).catch(() => setIcon(was)); };
  return <Segmented label="App icon" value={icon} options={[{ value: 'horizon', label: 'Horizon' }, { value: 'palm', label: 'Palm badge' }]} onChange={pick} />;
}

function IslandBadge() {
  return <OfflineBadge state={useIslandReady()} showSaving={false} explainer={ISLAND_EXPLAINER} />;
}

export function OfflineNote() {
  if (__OZO_ISLAND__) return <IslandBadge />;
  return <OfflineBadge assets={swAssets} explainer="The instruments, effects and visuals are saved on this device after the first load, so the studio keeps working without a connection. Everything you hear is made here." />;
}

export default function StudioHome() {
  const { path } = useRoute();
  const out = NOT_SHARED.find((r) => r.path === path);
  if (out) {
    return (
      <section className="page">
        <header className="page-head"><div><h1>{out.title}</h1></div></header>
        <GlassCard variant="panel"><Note>{__OZO_ISLAND__ ? <>{out.title} is not on the island: it works from your Mac's library and server, so it stays in the full ozo app. <a href="#/">Back to the island</a>.</> : <>{out.title} is not in the shared build. It works from the owner's own computer and files, so it stays there. <a href="#/">Back to the studio</a>.</>}</Note></GlassCard>
      </section>
    );
  }
  return (
    <section className="page studio-home">
      <header className="page-head"><div>{__OZO_ISLAND__
        ? <><h1>{BRAND.name} island</h1><p className="lede">The deserted-island build: every instrument, effect, visual and radio station of {BRAND.name} is inside this app. No network, no Mac, nothing to download. Nothing you play or record leaves this device.</p></>
        : <><h1>{BRAND.name} studio</h1><p className="lede">The instruments, effects and visuals of {BRAND.name}, running in your browser. Nothing you play or record leaves this device.</p></>}</div><div className="row">{__OZO_ISLAND__ && <IslandIconChoice />}<OfflineNote /></div></header>
      <GlassCard variant="panel" className="studio-radio" aria-label="Radio">
        <h2 className="studio-out-title">Radio</h2>
        <RadioPanel />
        <Note>Background music from ozo fm, made live {__OZO_ISLAND__ ? 'on this device' : 'in this browser'}. It keeps playing on every page (the radio pop, folded at the edge, has the controls); kekek, the jam keys, shows its scale.</Note>
      </GlassCard>
      <div className="studio-tiles">
        {routeIndex.list.map((r) => (
          <a key={r.path} className="card tool" href={`#${r.path}`}><Glyph name={r.glyph} size={16} /><span>{r.title}<small>{r.line}</small></span></a>
        ))}
      </div>
      <GlassCard variant="panel" className="studio-out">
        <h2 className="studio-out-title">{__OZO_ISLAND__ ? 'Not on the island' : 'Not in this shared build'}</h2>
        <ul>{LEFT_OUT.map((l) => <li key={l}>{l}</li>)}</ul>
        <Note>Captures save to your own Downloads. Your own files, the microphone and the camera stay on this device; nothing uploads.</Note>
      </GlassCard>
    </section>
  );
}
