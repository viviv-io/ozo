// Every registered pop on one page, outside ozo's shell: the page's own DockDeck with PopsMount, the way the shell
// mounts them. With the dev server running, open /modules/pops/demo.html. Nothing sounds until a pop's own button.
import 'maia-ui/styles.css';
import { StrictMode, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { DockDeck, PillButton } from 'maia-ui';
import { BusCapture } from '../capture/BusCapture';
import { POPS_DECK, PopsMount, pops, togglePop } from './index';

function Demo() {
  useSyncExternalStore(pops.subscribe, pops.version, pops.version);
  return (
    <DockDeck page="/pops-demo" storageKey={POPS_DECK} keys={null} peekLabel="Pops">
      <main style={{ padding: 24, maxWidth: 720 }}>
        <h1 style={{ margin: '0 0 6px' }}>Pops</h1>
        <p style={{ color: 'var(--ink-dim)', margin: '0 0 16px' }}>ozo's floating tools. In ozo each opens from ⌘K (fetef: "Open the … pop") on any page. Best on headphones for dusud · binaural.</p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {pops.all().map((p) => <PillButton key={p.id} onClick={() => togglePop(p.id)} title={p.line}>{p.title}</PillButton>)}
        </div>
      </main>
      <PopsMount />
      <BusCapture />
    </DockDeck>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><Demo /></StrictMode>);
