// Stand-ins the shared studio's build uses (vite.studio.ts) for pieces that only talk to the owner's machine:
// the Live link chip (Ableton) and lupul's Pool browser render nothing.
export function LiveLinkChip() { return null; }
export function SamplerPanel(_: unknown) { return null; }
