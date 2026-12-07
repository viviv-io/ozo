// The shared studio's home: what is here, what is not and why, and whether it works offline yet. Any address of a
// page the shared build leaves out lands here too (the shell falls back to HOME), and gets a plain note, not a broken
// page.
import { GlassCard, Note, OfflineBadge } from 'maia-ui';
import BRAND from '../../brand.json';
import '../../src/sharedFlag';
import { NOT_SHARED } from '../../src/routes';
import { routeIndex } from '../../src/routeIndex';
import { useRoute } from '../../src/router';
import { Glyph } from '../../src/ui/glyphs';
import { RadioPanel } from '../radio/RadioPanel';

/** The service worker's own precache list (vite.studio.ts writes it), so "Works offline" means every file is cached. */
const swAssets = () => fetch('/sw-assets.json').then((r) => r.json() as Promise<string[]>);

const LEFT_OUT = [
  'Your library, the Pool, Staging, the sample folders and anything else that lives on the owner\'s computer',
  'Song flow, the Mixer, Generate, Create, Smear and meld: they work from those libraries',
  'Live and Ableton links, streams, the station, the agents and the tool runner',
];

export function OfflineNote() {
  return <OfflineBadge assets={swAssets} explainer="The instruments, effects and visuals are saved on this device after the first load, so the studio keeps working without a connection. Everything you hear is made here." />;
}

export default function StudioHome() {
  const { path } = useRoute();
  const out = NOT_SHARED.find((r) => r.path === path);
  if (out) {
    return (
      <section className="page">
        <header className="page-head"><div><h1>{out.title}</h1></div></header>
        <GlassCard variant="panel"><Note>{out.title} is not in the shared build. It works from the owner's own computer and files, so it stays there. <a href="#/">Back to the studio</a>.</Note></GlassCard>
      </section>
    );
  }
  return (
    <section className="page studio-home">
      <header className="page-head"><div><h1>{BRAND.name} studio</h1><p className="lede">The instruments, effects and visuals of {BRAND.name}, running in your browser. Nothing you play or record leaves this device.</p></div><div className="row"><OfflineNote /></div></header>
      <GlassCard variant="panel" className="studio-radio" aria-label="Radio">
        <h2 className="studio-out-title">Radio</h2>
        <RadioPanel />
        <Note>Background music from ozo fm, made live in this browser. It keeps playing on every page (the radio pop, folded at the edge, has the controls); kekek, the jam keys, shows its scale.</Note>
      </GlassCard>
      <div className="studio-tiles">
        {routeIndex.list.map((r) => (
          <a key={r.path} className="card tool" href={`#${r.path}`}><Glyph name={r.glyph} size={16} /><span>{r.title}<small>{r.line}</small></span></a>
        ))}
      </div>
      <GlassCard variant="panel" className="studio-out">
        <h2 className="studio-out-title">Not in this shared build</h2>
        <ul>{LEFT_OUT.map((l) => <li key={l}>{l}</li>)}</ul>
        <Note>Captures save to your own Downloads. Your own files, the microphone and the camera stay on this device; nothing uploads.</Note>
      </GlassCard>
    </section>
  );
}
