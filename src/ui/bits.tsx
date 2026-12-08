// Small shared pieces: play button on the shared audio bus, tag chips, confirm dialog (maia-ui's ConfirmDialog),
// run log, page frame.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { bus } from '../../modules/audio';
import { audioUrl, follow, type Job } from '../api';
import { Glyph } from './glyphs';
import { Combobox, ConfirmDialog, EmptyState } from 'maia-ui';

export function useBus() {
  return useSyncExternalStore((f) => bus.subscribe(f), () => `${bus.src}|${bus.el.paused}|${Math.floor(bus.el.currentTime * 4)}`);
}
export function Play({ path, title }: { path: string; title?: string }) {
  useBus();
  const src = audioUrl(path);
  const on = bus.src.endsWith(src) && !bus.el.paused;
  return (
    <button type="button" className="play" aria-label={on ? 'Pause' : `Play ${title ?? ''}`} onClick={(e) => { e.stopPropagation(); on ? bus.pause() : bus.play(src, title ?? path).catch(() => {}); }}>
      <Glyph name={on ? 'pause' : 'play'} size={12} />
    </button>
  );
}

export interface TagLook { color: string; glyph: string; family: string }
const FAMILY_COLOR: Record<string, string> = { character: '#8fb3ff', mood: '#c79bff', texture: '#7fe0d0', use: '#ffc97a', genre: '#ff9fb8', source: '#b8c4a8' };
let looks: Record<string, TagLook> = {};
export const setLooks = (l: Record<string, TagLook>) => { looks = { ...looks, ...l }; };
export function TagChip({ tag, onRemove, onClick, compact }: { tag: string; onRemove?: () => void; onClick?: () => void; compact?: boolean }) {
  const l = looks[tag];
  const color = l?.color ?? FAMILY_COLOR[l?.family ?? ''] ?? 'var(--ink-dim)';
  return (
    <span className={`tag ${compact ? 'compact' : ''}`} style={{ ['--tag' as string]: color }} onClick={onClick} title={l?.family ? `${tag} · ${l.family}` : tag}>
      <Glyph name={l?.glyph ?? 'dot'} size={11} />
      {!compact && <span>{tag}</span>}
      {onRemove && <button type="button" aria-label={`Remove ${tag}`} onClick={(e) => { e.stopPropagation(); onRemove(); }}><Glyph name="close" size={9} /></button>}
    </span>
  );
}

// ---- confirm dialog: await confirm({...}) anywhere
type Ask = { title: string; body?: ReactNode; ok?: string; danger?: boolean; input?: { placeholder?: string; value?: string; list?: string[] }; resolve: (v: boolean, text?: string) => void };
let ask: ((a: Ask) => void) | null = null;
export const confirm = (a: Omit<Ask, 'resolve' | 'input'>) => new Promise<boolean>((resolve) => (ask ? ask({ ...a, resolve }) : resolve(window.confirm(a.title))));
/** A one-line text ask (a tag, a name). Resolves to the text, or null when cancelled. */
export const promptText = (a: Omit<Ask, 'resolve' | 'input'> & { input: NonNullable<Ask['input']> }) =>
  new Promise<string | null>((resolve) => (ask ? ask({ ...a, resolve: (v, t) => resolve(v && t ? t.trim() : null) }) : resolve(window.prompt(a.title))));
export function ConfirmHost() {
  const [a, setA] = useState<Ask | null>(null);
  useEffect(() => { ask = setA; return () => { ask = null; }; }, []);
  const [text, setText] = useState('');
  const latest = useRef('');  // Return in the field confirms in the same event that sets the text
  const put = (t: string) => { latest.current = t; setText(t); };
  useEffect(() => { put(a?.input?.value ?? ''); }, [a]);
  const done = (v: boolean) => { if (!a) return; a.resolve(v, latest.current); setA(null); };
  const options = (a?.input?.list ?? []).slice(0, 400).map((t) => ({ value: t, label: t }));
  return (
    <ConfirmDialog open={!!a} title={a?.title ?? ''} body={a?.body} confirmLabel={a?.ok ?? 'OK'} danger={a?.danger}
      onConfirm={() => done(true)} onCancel={() => done(false)}>
      {a?.input ? <Combobox label={a.title} hideLabel freeText autoFocus value={text} onChange={put}
        options={options} placeholder={a.input.placeholder} emptyText="Type a new one" /> : null}
    </ConfirmDialog>
  );
}

/** A run's live output. */
export function RunLog({ job, onEnd, max = 400 }: { job: Job | null; onEnd?: (status: string) => void; max?: number }) {
  const [lines, setLines] = useState<string[]>([]);
  const [status, setStatus] = useState('running');
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (!job) return;
    setLines([]); setStatus('running');
    return follow(job.id, (l) => setLines((x) => [...x.slice(-max), l]), (s) => { setStatus(s); onEnd?.(s); });
  }, [job?.id]);
  useEffect(() => { box.current?.scrollTo(0, box.current.scrollHeight); }, [lines]);
  if (!job) return null;
  return (
    <div className={`runlog ${status}`}>
      <div className="runlog-head"><span className={`dot ${status}`} />{job.title}<span className="faint"> · {status}</span>
        {status === 'running' && <button type="button" className="link" onClick={() => fetch(`/api/jobs/${job.id}/stop`, { method: 'POST' })}>Stop</button>}</div>
      <pre ref={box}>{lines.join('\n')}</pre>
    </div>
  );
}

/** `wide`: the page may grow past 1180 px (a page built around one big thing, like Streams' previews).
 *  `head={false}`: no page-head block (Streams folds its title/meta into the Autopilot rail under starfield's nav). */
export function Page({ title, line, actions, wide = false, head = true, children }: { title: string; line?: ReactNode; actions?: ReactNode; wide?: boolean; head?: boolean; children: ReactNode }) {
  return (
    <section className={wide ? 'page page-wide' : 'page'} data-head={head ? undefined : 'off'} aria-label={head ? undefined : title}>
      {head && (
        <header className="page-head">
          <div><h1>{title}</h1>{line && <p className="lede">{line}</p>}</div>
          {actions && <div className="row">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}
export const Empty = ({ children }: { children: ReactNode }) => <EmptyState compact>{children}</EmptyState>;

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []): { data: T | null; error: string; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(true), [n, setN] = useState(0);
  useEffect(() => {
    let live = true; setLoading(true);
    fn().then((d) => { if (live) { setData(d); setError(''); } }).catch((e) => live && setError(String(e.message ?? e))).finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [...deps, n]);
  return { data, error, loading, reload: () => setN((x) => x + 1) };
}
export const secs = (s: number | null | undefined) => (s == null ? '' : s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : `${s.toFixed(s < 10 ? 1 : 0)} s`);
export const bytes = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(0)} MB` : `${Math.round(b / 1e3)} KB`);
