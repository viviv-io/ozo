// Which overlays a stream shows (the owner, 7 Dec 2026: pick the overlays when launching a stream from starfield, saved per
// stream). The pieces are the overlay layout's own switches (layout.ts); the maker credit and a third-party look's
// credit have no switch and always show, and the station ident (name, clock) is part of every theme. A stream keeps
// the pieces it hides as a comma list ("poll,bursts"), so a piece added later starts on. Shared by the stream list
// (station-virtual), the Streams page, the broadcast page (#/broadcast?hide=) and ozo fm's stream mode. Pure.
import type { OverlayLayout } from './layout';

export type OverlayPiece = 'nowPlaying' | 'badge' | 'poll' | 'steering' | 'viewers' | 'bursts' | 'devMark' | 'control';
export const OVERLAY_PIECES: readonly { id: OverlayPiece; name: string; note: string }[] = [
  { id: 'nowPlaying', name: 'Now playing', note: 'the title, its progress and what is up next' },
  { id: 'badge', name: 'Original look badge', note: 'marks a Holo look made here' },
  { id: 'viewers', name: 'Viewer count', note: 'in the station ident' },
  { id: 'poll', name: 'Chat polls', note: 'the poll card while chat votes' },
  { id: 'steering', name: 'Chat steering', note: 'what chat is steering towards' },
  { id: 'bursts', name: 'Bursts', note: 'the confetti and glyph bursts on drops and owner commands' },
  { id: 'devMark', name: 'In active development watermark', note: 'Theme D terminal shell mark in the top corner the ident leaves free, while the stream is being built' },
  { id: 'control', name: 'Control spotlight', note: 'the keys you jam on air, while jam is armed and the cockpit shows it (off there by default)' },
];
const IDS = new Set<string>(OVERLAY_PIECES.map((p) => p.id));

/** The hidden pieces from a comma list (unknown names dropped, each once, in the list's order). */
export function parseHide(raw: string | null | undefined): OverlayPiece[] {
  if (!raw) return [];
  const out: OverlayPiece[] = [];
  for (const s of raw.split(',')) { const id = s.trim(); if (IDS.has(id) && !out.includes(id as OverlayPiece)) out.push(id as OverlayPiece); }
  return OVERLAY_PIECES.map((p) => p.id).filter((id) => out.includes(id));
}
/** A comma list for the hidden pieces (null when every piece shows). */
export function hideParam(hidden: readonly string[]): string | null {
  const ids = parseHide(hidden.join(','));
  return ids.length ? ids.join(',') : null;
}
/** One piece switched on or off in a hide list. */
export function toggleHide(raw: string | null | undefined, piece: OverlayPiece, show: boolean): string | null {
  const now = parseHide(raw).filter((p) => p !== piece);
  return hideParam(show ? now : [...now, piece]);
}
/** A layout with the hidden pieces switched off (nothing switched on: a piece the station has off stays off). */
export function applyHide(layout: OverlayLayout, hidden: readonly OverlayPiece[]): OverlayLayout {
  if (!hidden.length) return layout;
  const out = { ...layout };
  for (const p of hidden) out[p] = { ...out[p], on: false } as never;
  return out;
}
