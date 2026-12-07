// kerek (the FX rack) with nobon's stage, and the tape effects (yoyoy the looper, dilid the stretcher), as one page in
// the shared studio. The same demos as modules/fx/demo.html and tape-demo.html, inside ozo's shell.
import { Segmented } from 'maia-ui';
import { useState } from 'react';
import { FxDemo } from '../fx/FxDemo';
import { TapeDemo } from '../fx/TapeDemo';

const TABS = [{ value: 'rack', label: 'kerek and nobon' }, { value: 'tape', label: 'Tape: yoyoy and dilid' }] as const;

export default function FxPage() {
  const [tab, setTab] = useState<'rack' | 'tape'>('rack');
  return (
    <section className="page studio-fx">
      <header className="page-head"><div><h1>kerek FX and nobon</h1><p className="lede">The FX rack, nobon's one-knob stage and the tape effects, played by tikit's arp. Sound starts on your first click or key.</p></div>
        <div className="row"><Segmented label="FX page" value={tab} options={TABS} onChange={(v) => setTab(v)} /></div></header>
      {tab === 'rack' ? <FxDemo /> : <TapeDemo />}
    </section>
  );
}
