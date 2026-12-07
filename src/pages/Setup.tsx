import { useEffect, useState } from 'react';
import { FLAVOUR_LABEL } from '../flavour';
import BRAND from '../../brand.json';
import { get, post, toast } from '../api';
import { Page, useLoad } from '../ui/bits';
import { TierSelect } from '../ui/tier';
import { EmptyState, PillButton, PrimaryButton, TextButton } from 'maia-ui';
import { FourDSetupCard } from '../../modules/space/SpacePanel';
import { CaptureSetupCard } from '../../modules/capture/CaptureSetupCard';
import { EngineIconSetup } from '../brand/engine-icons/EngineIconSetup';

interface Root { id: string; label: string; path: string }
interface S { project: string | null; python: string; ollama: string; roots: Root[]; disks: string[]; liveProjects: string[]; skillDirs: string[]; plugin?: string | null }

/** First run and settings: where the project, your folders, Python and Ollama are. Kept in the settings file on this machine only. */
export default function Setup() {
  const { data, reload } = useLoad(() => get<{ settings: S; firstRun: boolean; check: Record<string, unknown> }>('/api/settings'));
  const mode = useLoad(() => get<{ mode: string; ceiling: string; net: boolean; ai: boolean; leftOut: { id: string; title: string }[] }>('/api/mode'));
  const [s, setS] = useState<S | null>(null);
  useEffect(() => { if (data) setS(data.settings); }, [data]);
  if (!s || !data) return <Page title="Setup"><EmptyState compact>Loading…</EmptyState></Page>;
  const c = data.check as { project: string; python: string; ollama: string; plugin: string; roots: (Root & { ok: boolean })[] };
  const save = async () => { try { const r = await post('/api/settings', s); toast(r.restart ? 'Saved. Restart ozo to open the new project.' : 'Saved'); reload(); } catch (e) { toast((e as Error).message, 'error'); } };
  const line = (k: keyof S, label: string, hint: string, state?: string) => (
    <label className="lab">{label} {state && <span className={state.startsWith('ok') ? '' : 'faint'}>· {state}</span>}
      <input className="inp" value={(s[k] as string) ?? ''} placeholder={hint} onChange={(e) => setS({ ...s, [k]: e.target.value || null })} /></label>
  );
  const list = (k: 'disks' | 'liveProjects' | 'skillDirs', label: string, hint: string) => (
    <label className="lab">{label}<textarea className="inp" rows={2} value={s[k].join('\n')} placeholder={hint} onChange={(e) => setS({ ...s, [k]: e.target.value.split('\n').map((x) => x.trim()).filter(Boolean) })} /></label>
  );
  return (
    <Page title="Setup" line={data.firstRun ? `${BRAND.mission} Point ozo at a project and the folders you want it to find sounds in.` : 'Where things are on this machine. Kept in ~/.config/ozo/settings.json, which never leaves this machine.'}
      actions={<><span className="dim">Show tools that need</span><TierSelect /><PrimaryButton onClick={save}>Save</PrimaryButton></>}>
      <div className="cols">
        <div className="card stack">
          <h3>This build: {FLAVOUR_LABEL}</h3>
          <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>
            {__OZO_FLAVOUR__ === 'full' ? 'Everything. With no internet, what needs it says so and the rest keeps working.' : __OZO_FLAVOUR__ === 'offline' ? 'Never uses the internet. Local models through Ollama on this machine are allowed.' : 'No AI of any kind and no internet: scripts only.'}
            {mode.data && mode.data.mode !== __OZO_FLAVOUR__ && <b> The server runs in {mode.data.mode} mode: start it with --mode {__OZO_FLAVOUR__}.</b>}
          </p>
          {mode.data && (mode.data.leftOut.length ? <><b style={{ fontSize: 12.5 }}>Left out</b><ul className="dim" style={{ margin: 0, fontSize: 12.5 }}>{mode.data.leftOut.map((f) => <li key={f.id}>{f.title}</li>)}</ul></> : <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>Nothing is left out.</p>)}
        </div>
        <div className="card stack">
          <h3>Look and feel</h3>
          <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>Panel opacity, corner roundness, theme, control effects and comfort moved to Preferences (⌘, in the ozo app). The comfort menu at the bottom of the rail (⌥⌘M) is still the quick version.</p>
          <div><PillButton size="sm" onClick={() => { location.hash = '/preferences/look'; }}>Open Look and feel</PillButton></div>
        </div>
        <CaptureSetupCard />
        <EngineIconSetup />
        <div className="card stack">
          <h3>Project</h3>
          {line('project', 'Project folder', 'a folder with Staging/ (stage.py, catalog.csv)', c.project)}
          {line('python', 'Python 3 with numpy', 'python3', c.python)}
          {__OZO_AI__ && line('ollama', 'Ollama (optional)', 'http://localhost:11434', c.ollama)}
          {line('plugin', 'Project plugin (optional)', '<project>/Staging/ozo/plugin.ts', c.plugin)}
        </div>
        <div className="card stack">
          <h3>Your folders</h3>
          <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>Read-only. ozo lists and plays them; the project’s catalog tools measure and tag them.</p>
          {s.roots.map((r, i) => (
            <div key={i} className="row">
              <input className="inp" style={{ width: 160 }} value={r.label} onChange={(e) => setS({ ...s, roots: s.roots.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} aria-label="Label" />
              <input className="inp" style={{ flex: 1 }} value={r.path} onChange={(e) => setS({ ...s, roots: s.roots.map((x, j) => (j === i ? { ...x, path: e.target.value } : x)) })} aria-label="Path" />
              <span className="faint" style={{ width: 50 }}>{c.roots[i]?.ok ? 'ok' : c.roots[i] ? 'missing' : ''}</span>
              <TextButton aria-label={`Remove ${r.path || 'this folder'}`} onClick={() => setS({ ...s, roots: s.roots.filter((_, j) => j !== i) })}>Remove</TextButton>
            </div>
          ))}
          <PillButton size="sm" onClick={() => setS({ ...s, roots: [...s.roots, { id: `f${Date.now().toString(36)}`, label: 'Folder', path: '' }] })}>Add a folder</PillButton>
          {list('disks', 'Disks to watch (Tidy)', 'one mount point per line')}
          {list('liveProjects', 'Live projects folders (Tidy)', 'one folder per line')}
          {list('skillDirs', 'Skill folders (Tools page descriptions)', 'one folder per line')}
        </div>
      </div>
    </Page>
  );
}
