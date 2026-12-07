// The one-line capture mount for any ozo tool that makes sound: give it the tool's id, its public name and a
// function that returns the node(s) to listen to (it asks again twice a second, since most tools only build their
// audio on the first press). Tools with MIDI use useCapture + CaptureBar instead, to feed it notes.
//
//   <CaptureMount tool="generate" name="Generate" nodes={() => [gen?.flow.analyserNode]} />
import { useEffect, useRef, useState } from 'react';
import type { CaptureMeta } from './core';
import { CaptureBar } from './CaptureBar';
import { useCapture } from './useCapture';

type Node = AudioNode | null | undefined;

export function CaptureMount({ tool, name, nodes, describe, staticSite }: {
  tool: string;
  name: string;
  nodes: () => Node | readonly Node[];
  describe?: () => Partial<CaptureMeta>;
  staticSite?: boolean;
}) {
  const get = useRef(nodes); get.current = nodes;
  const [list, setList] = useState<AudioNode[]>([]);
  useEffect(() => {
    const poll = () => {
      const n = get.current();
      const next = (Array.isArray(n) ? n : [n]).filter((x): x is AudioNode => !!x);
      setList((cur) => (cur.length === next.length && cur.every((x, i) => x === next[i]) ? cur : next));
    };
    poll();
    const t = setInterval(poll, 500);
    return () => clearInterval(t);
  }, []);
  const d = useRef(describe); d.current = describe;
  const cap = useCapture({
    tool, staticSite,
    sources: list.map((n) => ({ analyser: n, context: n.context })),
    describe: () => ({ source: { id: tool, name }, ...d.current?.() }),
  });
  return <CaptureBar cap={cap} midi={false} />;
}
