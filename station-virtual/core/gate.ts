// The Go live gate. Live sends a stream to a platform, so it never starts from a click: the owner asks for a
// challenge (the exact preview frame he is looking at and the build that would go out), then types "live" and the
// build hash himself. The challenge is single-use, short-lived and tied to that frame and that build: a new build or a
// stale frame means asking again. Pure (tested).

export interface Challenge { id: string; nonce: string; build: string; frameAt: number; issuedAt: number }
export interface GateInput { nonce: string; typed: string; frameAt: number }
export type GateResult = { ok: true } | { ok: false; why: string };

/** How long a challenge holds. */
export const GATE_MS = 120_000;
/** The newest a preview frame must be when the challenge is issued. */
export const FRAME_MAX_AGE_MS = 30_000;

/** What the owner types: live, a space, the build hash. */
export const phrase = (build: string) => `live ${build}`;
const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** A challenge for one stream, or why there can't be one (no frame yet, no build hash). */
export function challenge(id: string, build: string, frameAt: number | null, now: number, nonce: string): Challenge | { why: string } {
  if (!/^[0-9a-f]{7,40}$/.test(build)) return { why: 'no build hash (is this a git checkout?)' };
  if (frameAt === null) return { why: 'no preview frame yet: start a test first and wait for the picture' };
  if (now - frameAt > FRAME_MAX_AGE_MS) return { why: 'the preview frame is stale: start a test so a fresh one arrives' };
  return { id, nonce, build, frameAt, issuedAt: now };
}

/** Whether the owner's answer opens the gate for this challenge. */
export function checkGate(c: Challenge | undefined, input: GateInput, now: number, build: string): GateResult {
  if (!c) return { ok: false, why: 'ask for a challenge first' };
  if (typeof input.nonce !== 'string' || input.nonce !== c.nonce) return { ok: false, why: 'that challenge is not the current one' };
  if (now - c.issuedAt > GATE_MS) return { ok: false, why: 'the challenge ran out: ask again' };
  if (build !== c.build) return { ok: false, why: `the build changed (${c.build} → ${build}): look at the new frame and ask again` };
  if (input.frameAt !== c.frameAt) return { ok: false, why: 'that is not the frame the challenge showed' };
  if (typeof input.typed !== 'string' || norm(input.typed) !== norm(phrase(c.build))) return { ok: false, why: `type exactly: ${phrase(c.build)}` };
  return { ok: true };
}

/** Below this the stream counts as silent, and Go live refuses (a silent stream is a broken one). */
export const SILENT_DB = -60;
/** The page's own silence counter (seconds) may reach this before Go live refuses. */
export const SILENT_MAX_S = 3;
/** Why Go live must refuse for sound, or null when there is sound. */
export function silence(audioDb: number | null, silentFor: number): string | null {
  if (audioDb === null) return 'no audio level from the page yet: wait for the test to report sound';
  if (audioDb < SILENT_DB || silentFor > SILENT_MAX_S) return `the stream is silent (${Math.round(audioDb)} dB${silentFor > SILENT_MAX_S ? `, silent for ${Math.round(silentFor)} s` : ''}): not going live without sound`;
  return null;
}
