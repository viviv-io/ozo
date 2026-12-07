import { useEffect, useRef, useState } from 'react';
import { OFFLINE_NOTE, useOnline } from '../ui/online';
import '../flavour';
import { emit, follow, get, post, toast } from '../api';
import { Page, confirm, useLoad } from '../ui/bits';
import { PillButton, PrimaryButton, Select } from 'maia-ui';

interface Ev { kind: string; text: string; file?: string }
const MARK: Record<string, string> = { step: '▸', tool: '⚙', out: '│', done: '✓', stop: '■', think: '…', handoff: '→', error: '✗' };

/** The local agent first: Ollama status, a quick ask, and Staging/local_agent.py with live steps and handoffs. */
export default function Agent() {
  const ollama = useLoad(() => get('/api/ollama'));
  const online = useOnline();
  const [model, setModel] = useState('qwen3:8b');
  const [ask, setAsk] = useState(''), [answer, setAnswer] = useState(''), [asking, setAsking] = useState(false);
  const [task, setTask] = useState(''), [events, setEvents] = useState<Ev[]>([]), [running, setRunning] = useState(false);
  const [handoff, setHandoff] = useState<{ path: string; text: string } | null>(null);
  const stop = useRef<() => void>(() => {});
  useEffect(() => () => stop.current(), []);
  const models: string[] = (ollama.data?.models ?? []).map((m: { name: string }) => m.name);
  const doAsk = async () => {
    setAsking(true); setAnswer('');
    try { const r = await post('/api/ollama/ask', { model, prompt: ask }); setAnswer(`${r.text}\n\n(${(r.ms / 1000).toFixed(1)} s)`); } catch (e) { setAnswer(`✗ ${(e as Error).message}`); }
    setAsking(false);
  };
  const run = async () => {
    setEvents([]); setHandoff(null); setRunning(true);
    try {
      const j = await post('/api/agent', { task, model }); emit({ type: 'job', job: j });
      stop.current = follow(j.id, (l) => {
        try { const e = JSON.parse(l) as Ev; setEvents((x) => [...x, e]); if (e.kind === 'handoff' && e.file) get(`/api/handoff?p=${encodeURIComponent(e.file)}`).then(setHandoff).catch(() => {}); }
        catch { if (!l.startsWith('$ ') && !l.startsWith('[')) setEvents((x) => [...x, { kind: 'out', text: l }]); }
      }, () => setRunning(false));
    } catch (e) { toast((e as Error).message, 'error'); setRunning(false); }
  };
  const send = async (to: 'opencode' | 'copilot' | 'claude') => {
    if (!handoff) return;
    if (!(await confirm({ title: `Open ${to === 'opencode' ? 'OpenCode' : to === 'copilot' ? 'Copilot' : 'Claude Code'} on this brief?`, body: 'A Terminal window opens in the project with the brief as the task.', ok: 'Open' }))) return;
    post('/api/handoff/send', { path: handoff.path, to, confirmed: true }).then(() => toast('Opened in Terminal')).catch((e) => toast(e.message, 'error'));
  };
  return (
    <Page title="Local agent" line="Local models first (Ollama on this Mac). The agent runs the project’s tools from Staging/tools.json and stops with a handoff brief when it needs you or a bigger model.">
      <div className="cols">
        <div className="card stack">
          <h3>Ollama</h3>
          {ollama.data && !ollama.data.up ? <p className="dim">Ollama isn’t running. Start it to use local models; everything else works without it.</p>
            : <p className="dim" style={{ margin: 0 }}>{ollama.data ? `${models.length} models · ${ollama.data.version ?? ''}${ollama.data.models.some((m: { cloud: boolean }) => m.cloud) ? ' · cloud models available' : ''}` : 'Checking…'}</p>}
          <Select label="Model" layout="stack" value={model} onChange={setModel} options={(models.length ? models : ['qwen3:8b']).map((m: string) => ({ value: m, label: m }))} />
          <textarea className="inp" aria-label="Ask the local model" rows={3} placeholder="Ask the local model anything (thinking off)" value={ask} onChange={(e) => setAsk(e.target.value)} />
          <div className="row end"><PillButton disabled={!ask || asking} onClick={doAsk}>{asking ? 'Asking…' : 'Ask'}</PillButton></div>
          {answer && <pre className="mono" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{answer}</pre>}
        </div>
        <div className="card stack">
          <h3>Agent</h3>
          <textarea className="inp" aria-label="Agent task" rows={3} placeholder="e.g. list the waiting review samples from Abductions and suggest keeps" value={task} onChange={(e) => setTask(e.target.value)} />
          <div className="row end"><PrimaryButton disabled={!task || running} onClick={run}>{running ? 'Working…' : 'Run agent'}</PrimaryButton></div>
          <div className="stack" style={{ maxHeight: 360, overflowY: 'auto' }}>{events.map((e, i) => (
            <div key={i} className="mono" style={{ color: e.kind === 'error' ? '#ffb3b3' : e.kind === 'out' ? 'var(--ink-faint)' : 'var(--ink-dim)', whiteSpace: 'pre-wrap' }}>{MARK[e.kind] ?? '·'} {e.text}</div>
          ))}</div>
          {handoff && <div className="card stack">
            <b>Handoff: {handoff.path.split('/').pop()}</b>
            <pre className="mono" style={{ whiteSpace: 'pre-wrap', maxHeight: 160, overflow: 'auto', margin: 0 }}>{handoff.text}</pre>
            <div className="row">
              <PillButton onClick={() => send('opencode')}>OpenCode (local)</PillButton>
              {__OZO_NET__ && <>
                <PillButton disabled={!online} title={online ? undefined : OFFLINE_NOTE} onClick={() => send('copilot')}>Copilot</PillButton>
                <PillButton disabled={!online} title={online ? undefined : OFFLINE_NOTE} onClick={() => send('claude')}>Claude Code</PillButton>
              </>}
              <PillButton onClick={() => navigator.clipboard.writeText(handoff.text).then(() => toast('Brief copied'))}>Copy</PillButton>
            </div>
          </div>}
        </div>
      </div>
    </Page>
  );
}
