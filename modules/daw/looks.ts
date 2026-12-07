// senes's looks: three takes on the whole view from the design pass (~/singularity/viviv/personal/design-pass,
// passes/senes-look). The default ships selected; the others stay choosable once the owner picks (Look menu).
export type DawLook = 'glass' | 'console' | 'ecto';
export const DAW_LOOKS: readonly { id: DawLook; label: string; line: string }[] = [
  { id: 'glass', label: 'Glass', line: 'ozo glass over Holo: soft panels, track colours as edges and fills' },
  { id: 'console', label: 'Console', line: 'Flat near-black, tight hairline grid, mono numbers, denser rows' },
  { id: 'ecto', label: 'Ecto', line: 'viviv ecto accents: playing clips glow in their colour, the playhead and brace in ecto' },
];
const KEY = 'ozo.daw.look';
export const lookOf = (): DawLook => {
  try { const v = localStorage.getItem(KEY); return DAW_LOOKS.some((l) => l.id === v) ? (v as DawLook) : 'glass'; } catch { return 'glass'; }
};
export const saveLook = (l: DawLook): void => { try { localStorage.setItem(KEY, l); } catch { /* private mode */ } };
