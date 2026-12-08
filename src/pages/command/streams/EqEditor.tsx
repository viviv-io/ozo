// beleb's own editor (modules/eq BelebPage.tsx, BelebEditor) on an EQ that plays on the stream (8 Dec 2026): a state-only
// node (createStateNode) stands in for the audio one, the editor runs in its remote mode (no analyser, bypass or page
// keys; there is no sound here), and every change goes out as the whole state. Loaded lazily (default export).
import { useRef } from 'react';
import { BelebEditor } from '../../../../modules/eq/BelebPage';
import { parseState, type BelebState } from '../../../../modules/eq/design';
import { createStateNode } from '../../../../modules/eq/stateNode';
import type { BelebNode } from '../../../../modules/eq/node';

export interface EqEditorProps { state: BelebState; onChange: (s: BelebState) => void; title: string; color?: string; height?: number }

const sigOf = (s: BelebState) => JSON.stringify(parseState(s));

/** Follows the stream: when the state arrives changed from elsewhere (the first load, another window), the editor
 *  starts again from it; its own edits come back equal and leave it as it is (selection, undo). */
export default function EqEditor({ state, onChange, title, color, height = 280 }: EqEditorProps) {
  const send = useRef(onChange); send.current = onChange;
  const cur = useRef<{ node: BelebNode; gen: number } | null>(null);
  if (!cur.current || sigOf(cur.current.node.save()) !== sigOf(state)) {
    cur.current = { node: createStateNode(state, (s) => send.current(s)), gen: (cur.current?.gen ?? 0) + 1 };
  }
  return <BelebEditor key={cur.current.gen} node={cur.current.node} sampleRate={48000} title={title} remote color={color} height={height} />;
}
