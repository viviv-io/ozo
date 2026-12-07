// A small graphic per tape format, in ozo's own look (hairlines, the viviv spectrum, the dark ground). Three styles
// came out of the lopol-tapes design pass (design-pass passes/lopol-tapes): 'reels' (suggested default: the two hubs
// seen through a window, each format with its own hub and tint), 'shells' (a shell outline with a label stripe) and
// 'badges' (a round badge with a pattern per format). Colours are CSS variables, so they follow the theme.
import type { TapeFormatId } from './tapes';

export type TapeArtStyle = 'reels' | 'shells' | 'badges';
export const TAPE_ART_STYLES: readonly { id: TapeArtStyle; name: string }[] = [
  { id: 'reels', name: 'Reels' }, { id: 'shells', name: 'Shells' }, { id: 'badges', name: 'Badges' },
];
export const DEFAULT_TAPE_ART: TapeArtStyle = 'reels';

/** Each format's tint from the viviv spectrum. */
export const FORMAT_TINT: Record<TapeFormatId, string> = {
  clean: 'var(--track-7)', warm4: 'var(--track-2)', worn: 'var(--track-4)', digital: 'var(--track-10)',
};

const INK = 'var(--ink-dim)';
const FAINT = 'var(--hairline-strong)';

function Hub({ cx, cy, r, kind, tint }: { cx: number; cy: number; r: number; kind: TapeFormatId; tint: string }) {
  const spokes = kind === 'clean' ? 3 : kind === 'warm4' ? 6 : kind === 'worn' ? 5 : 0;
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={tint} strokeWidth={1.4} />
      {kind === 'digital'
        ? <rect x={cx - r * 0.35} y={cy - r * 0.35} width={r * 0.7} height={r * 0.7} rx={1} fill="none" stroke={tint} strokeWidth={1.1} />
        : Array.from({ length: spokes }, (_, k) => { const a = (k / spokes) * Math.PI * 2 + (kind === 'worn' ? 0.3 : 0); return <line key={k} x1={cx + Math.cos(a) * r * 0.3} y1={cy + Math.sin(a) * r * 0.3} x2={cx + Math.cos(a) * r * 0.82} y2={cy + Math.sin(a) * r * 0.82} stroke={tint} strokeWidth={1} strokeLinecap="round" />; })}
      <circle cx={cx} cy={cy} r={r * 0.18} fill={tint} />
    </g>
  );
}

function Reels({ format, tint }: { format: TapeFormatId; tint: string }) {
  if (format === 'digital') return (
    <>
      <rect x={6} y={4} width={36} height={28} rx={3} fill="none" stroke={FAINT} />
      <circle cx={24} cy={18} r={10} fill="none" stroke={tint} strokeWidth={1.4} />
      <circle cx={24} cy={18} r={2.4} fill={tint} />
      <rect x={30} y={6} width={10} height={10} rx={1.5} fill="none" stroke={INK} strokeWidth={0.9} />
    </>
  );
  const worn = format === 'worn';
  return (
    <>
      <rect x={2} y={6} width={44} height={24} rx={6} fill="none" stroke={FAINT} />
      <rect x={10} y={11} width={28} height={14} rx={7} fill="rgba(0,0,0,.35)" stroke={INK} strokeWidth={0.8} />
      <Hub cx={17} cy={18} r={worn ? 6 : 5.5} kind={format} tint={tint} />
      <Hub cx={31} cy={18} r={worn ? 4.2 : 5.5} kind={format} tint={tint} />
      {format === 'warm4' && <path d="M8 29 h32" stroke={tint} strokeWidth={1} opacity={0.6} />}
      {worn && <path d="M6 9 l4 2 M40 26 l3 1" stroke={INK} strokeWidth={0.8} opacity={0.7} />}
    </>
  );
}

function Shells({ format, tint }: { format: TapeFormatId; tint: string }) {
  if (format === 'digital') return (
    <>
      <path d="M8 4 h28 l6 6 v22 h-34 z" fill="none" stroke={FAINT} />
      <rect x={13} y={4} width={14} height={9} fill="none" stroke={tint} strokeWidth={1.2} />
      <rect x={12} y={20} width={20} height={8} rx={1.5} fill={tint} opacity={0.3} />
    </>
  );
  return (
    <>
      <path d="M3 7 h42 v22 h-8 l-3 -4 h-20 l-3 4 h-8 z" fill="none" stroke={FAINT} />
      <rect x={7} y={10} width={34} height={6} rx={1} fill={tint} opacity={format === 'worn' ? 0.25 : 0.45} />
      <circle cx={17} cy={21} r={2.6} fill="none" stroke={INK} />
      <circle cx={31} cy={21} r={2.6} fill="none" stroke={INK} />
      {format === 'warm4' && [0, 1, 2, 3].map((k) => <rect key={k} x={9 + k * 8} y={11.5} width={6} height={3} rx={0.5} fill={tint} />)}
      {format === 'worn' && <path d="M9 13 q6 -3 12 0 t12 0" stroke={tint} fill="none" strokeWidth={1} />}
    </>
  );
}

function Badges({ format, tint }: { format: TapeFormatId; tint: string }) {
  return (
    <>
      <circle cx={24} cy={18} r={14} fill="none" stroke={FAINT} />
      <circle cx={24} cy={18} r={11} fill="none" stroke={tint} strokeWidth={1.3} />
      {format === 'clean' && <path d="M17 18 h14" stroke={tint} strokeWidth={1.4} strokeLinecap="round" />}
      {format === 'warm4' && [0, 1, 2, 3].map((k) => <path key={k} d={`M${17.5 + k * 4.3} 13 v10`} stroke={tint} strokeWidth={1.4} strokeLinecap="round" />)}
      {format === 'worn' && <path d="M15 18 q3 -5 6 0 t6 0 t6 0" stroke={tint} fill="none" strokeWidth={1.4} strokeLinecap="round" />}
      {format === 'digital' && [0, 1, 2].map((r) => [0, 1, 2].map((c) => <rect key={`${r}${c}`} x={19 + c * 3.6} y={13 + r * 3.6} width={2.2} height={2.2} fill={tint} />))}
    </>
  );
}

/** The format's graphic (48 x 36 viewBox). */
export function TapeArt({ format, style = DEFAULT_TAPE_ART, size = 36, title }: { format: TapeFormatId; style?: TapeArtStyle; size?: number; title?: string }) {
  const tint = FORMAT_TINT[format];
  return (
    <svg className="lopol-tape-art" viewBox="0 0 48 36" width={(size * 48) / 36} height={size} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      {style === 'reels' ? <Reels format={format} tint={tint} /> : style === 'shells' ? <Shells format={format} tint={tint} /> : <Badges format={format} tint={tint} />}
    </svg>
  );
}
