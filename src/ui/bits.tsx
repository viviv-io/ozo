// Small ozo pieces: play button on the shared audio bus, tag chips, the empty line. The page frame, loader, confirm,
// toast and job log are maia-ui's (PageFrame, useLoad, confirm, ToastHost, JobLog), shared with Starfield.
import { useSyncExternalStore, type ReactNode } from 'react';
import { bus } from '../../modules/audio';
import { audioUrl } from '../api';
import { Glyph } from './glyphs';
import { EmptyState } from 'maia-ui';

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

export const Empty = ({ children }: { children: ReactNode }) => <EmptyState compact>{children}</EmptyState>;

export const secs = (s: number | null | undefined) => (s == null ? '' : s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : `${s.toFixed(s < 10 ? 1 : 0)} s`);
export const bytes = (b: number) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(0)} MB` : `${Math.round(b / 1e3)} KB`);
