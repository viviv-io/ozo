// Site PIN (dev build only): the one 4-digit PIN that unlocks ozo's private sites (ozo.viviv.io, fm.ozo.viviv.io,
// viviv.io), each behind the same PIN gate (modules/ozo-fm/gate/gate.ts). The PIN lives only in this Mac's Keychain
// (service SERVICE); Cloudflare holds only its PBKDF2 hash, as the PIN_HASH secret of each Pages project, production
// and preview. Reset draws a new PIN, keeps the old one as SERVICE-previous, saves the new one and pushes its hash.
// The PIN and the hash travel only through stdin (security -i, wrangler's piped secret), never argv, files or logs.
// The state file (~/.config/ozo/site-pin.json) records when and where the hash went: no PIN, no hash.
import { fingerprint, gateDb, writePingGate, writeRow } from './instant';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { makePinHash } from '../ozo-fm/gate/gate';

export const SERVICE = 'ozo-site-pin';
export const ACCOUNT = 'ozo';
export const PROJECTS = ['ozo-site', 'ozo-fm', 'viviv-site', 'ozo-studio'] as const;
export const ENVS = ['production', 'preview'] as const;
export const statePath = (home = homedir()) => process.env.OZO_SITE_PIN_STATE || join(home, '.config', 'ozo', 'site-pin.json');

export interface Run { code: number; out: string; err: string }
export type Exec = (cmd: string[], o?: { stdin?: string; env?: Record<string, string | undefined>; cwd?: string }) => Promise<Run>;
export interface Push { project: string; env: string; ok: boolean; at: string; secret?: string; note?: string }
export interface State { at: string | null; action: 'reset' | 'push' | 'guest' | 'owner-key' | 'enroll' | 'totp' | 'join' | 'ping-gate' | null; pushes: Push[]; guestExpires?: string;
  /** Instant mode (the D1 row): the public fingerprint of what was written, when, and when each site was first seen with it. */
  instant?: { fp: string; at: string; liveAt: Record<string, string> };
  /** Public PIN / ping gate: open=true means viviv/ozo sites are ungated (D1 ping_gate row, instant). */
  pingGate?: { open: boolean; at: string } }
/** The guest code, if one is kept and its window has not ended (the code itself is only ever returned by Reveal). */
export interface Guest { has: boolean; expires: string | null }
export interface Overview { hasPin: boolean; length: number; service: string; projects: readonly string[]; state: State; guest: Guest; pingGate: { open: boolean; at: string | null } }
export interface PingGateStatus { open: boolean; at: string | null; ok: boolean; note?: string }

export const exec: Exec = async (cmd, o = {}) => {
  const p = Bun.spawn(cmd, { stdin: o.stdin === undefined ? 'ignore' : new TextEncoder().encode(o.stdin), stdout: 'pipe', stderr: 'pipe', env: o.env ?? process.env, cwd: o.cwd });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
};

/** A uniform 4-digit PIN from the CSPRNG (rejection sampling, so no digit is likelier than another). */
export function newPin(rand: (a: Uint16Array) => Uint16Array = (a) => crypto.getRandomValues(a)): string {
  for (;;) {
    const [n] = rand(new Uint16Array(1));
    if (n! < 60_000) return String(n! % 10_000).padStart(4, '0');
  }
}

export async function readPin(run: Exec = exec, service = SERVICE): Promise<string | null> {
  const r = await run(['security', 'find-generic-password', '-s', service, '-a', ACCOUNT, '-w']);
  const pin = r.out.trim();
  return r.code === 0 && /^\d{4}$/.test(pin) ? pin : null;
}

/** Saves a PIN in the Keychain through `security -i` on stdin, so it never shows in the process list; reads it back. */
export async function savePin(pin: string, run: Exec = exec, service = SERVICE): Promise<void> {
  if (!/^\d{4}$/.test(pin)) throw new Error('a PIN is four digits');
  await run(['security', '-i'], { stdin: `add-generic-password -U -s ${service} -a ${ACCOUNT} -l "ozo site PIN" -w ${pin}\n` });
  if ((await readPin(run, service)) !== pin) throw new Error(`could not save the PIN in the Keychain (${service})`);
}

/** The environment wrangler runs in: Node ≥22.12 first on PATH (prefer node@22; node@24 can fail to load simdjson on some Macs). */
export const wranglerEnv = (base: NodeJS.ProcessEnv = process.env, has: (p: string) => boolean = existsSync) => {
  const node22 = '/opt/homebrew/opt/node@22/bin';
  const node24 = '/opt/homebrew/opt/node@24/bin';
  const pref = has(node22) ? node22 : has(node24) ? node24 : '';
  return { ...base, PATH: pref ? `${pref}:${base.PATH}` : base.PATH };
};

/** PIN_HASH to each project's production and preview, in parallel, the hash on stdin only. */
export async function pushHash(hash: string, projects: readonly string[] = PROJECTS, run: Exec = exec, now = () => new Date(), name = 'PIN_HASH'): Promise<Push[]> {
  const env = wranglerEnv();
  // wrangler 4.170.0, pinned, run from a new empty folder (4.171 turned pages commands into Workers deploys of the folder).
  const cwd = mkdtempSync(join(tmpdir(), 'site-pin-'));
  return Promise.all(projects.flatMap((project) => ENVS.map(async (e): Promise<Push> => {
    const r = await run(['bunx', 'wrangler@4.170.0', 'pages', 'secret', 'put', name, '--project-name', project, '--env', e], { stdin: hash, env, cwd });
    const ok = r.code === 0 && /Success/i.test(r.out + r.err);
    // A short, scrubbed reason when it failed (wrangler never prints the value, but make sure).
    const note = ok ? undefined : ((r.err || r.out).split('\n').map((l) => l.trim()).filter((l) => /error|not exist|✘|\[ERROR\]/i.test(l))[0] ?? `exit ${r.code}`).split(hash).join('…').slice(0, 160);
    return { project, env: e, ok, at: now().toISOString(), ...(name !== 'PIN_HASH' ? { secret: name } : {}), ...(note ? { note } : {}) };
  })));
}

/** Records when each site was first seen with the fingerprint just written (instant mode), so the measured time survives a reload. */
export function markLive(keys: readonly string[], fp: string, path = statePath(), now = () => new Date()): State {
  const st = readState(path);
  if (!st.instant || st.instant.fp !== fp) return st;
  const fresh = keys.filter((k) => !st.instant!.liveAt[k]);
  if (!fresh.length) return st;
  for (const k of fresh) st.instant.liveAt[k] = now().toISOString();
  return writeState(st, path);
}

export function readState(path = statePath()): State {
  try { return JSON.parse(readFileSync(path, 'utf8')) as State; } catch { return { at: null, action: null, pushes: [] }; }
}

function writeState(s: State, path = statePath()) {
  mkdirSync(dirname(path), { recursive: true });
  // Merge: a push to some projects keeps the others' last result.
  const prev = readState(path);
  const old = prev.pushes.filter((p) => !s.pushes.some((n) => n.project === p.project && n.env === p.env && n.secret === p.secret));
  const all = {
    ...s,
    ...(s.guestExpires || prev.guestExpires ? { guestExpires: s.guestExpires ?? prev.guestExpires } : {}),
    ...(s.instant || prev.instant ? { instant: s.instant ?? prev.instant } : {}),
    ...(s.pingGate || prev.pingGate ? { pingGate: s.pingGate ?? prev.pingGate } : {}),
    pushes: [...s.pushes, ...old].sort((a, b) => a.project.localeCompare(b.project) || a.env.localeCompare(b.env)),
  };
  writeFileSync(path, JSON.stringify(all, null, 2) + '\n', { mode: 0o600 });
  return all;
}

export async function overview(run: Exec = exec, path = statePath()): Promise<Overview> {
  const pin = await readPin(run);
  const state = readState(path);
  const g = await readPin(run, GUEST_SERVICE);
  const live = g !== null && !!state.guestExpires && Date.parse(state.guestExpires) > Date.now();
  const pg = state.pingGate;
  return {
    hasPin: pin !== null, length: pin?.length ?? 0, service: SERVICE, projects: PROJECTS, state,
    guest: { has: live, expires: live ? state.guestExpires! : null },
    pingGate: { open: pg?.open ?? false, at: pg?.at ?? null },
  };
}

/** Lift or restore the public PIN / ping gate instantly via D1 (every request reads it). Local state records the last set. */
export async function setPingGate(open: boolean, run: Exec = exec, path = statePath(), now = () => new Date(), db: string | null = gateDb()): Promise<PingGateStatus> {
  const at = now().toISOString();
  if (!db) {
    writeState({ ...readState(path), at, action: 'ping-gate', pushes: readState(path).pushes, pingGate: { open, at } }, path);
    return { open, at, ok: false, note: 'no GATE_DB on this Mac; stored locally only (edge still needs the D1 row)' };
  }
  const w = await writePingGate(db, open, at, run, wranglerEnv());
  const prev = readState(path);
  writeState({
    at,
    action: 'ping-gate',
    pushes: [{ project: 'all', env: 'all', ok: w.ok, at, secret: 'PING_GATE', ...(w.note ? { note: w.note } : {}) }],
    ...(prev.guestExpires ? { guestExpires: prev.guestExpires } : {}),
    ...(prev.instant ? { instant: prev.instant } : {}),
    pingGate: { open, at },
  }, path);
  return { open, at, ok: w.ok, ...(w.note ? { note: w.note } : {}) };
}

/** Last known ping-gate open flag from this Mac's state file (edge truth is D1 / /__gate/ping-status). */
export function getPingGate(path = statePath()): PingGateStatus {
  const pg = readState(path).pingGate;
  return { open: pg?.open ?? false, at: pg?.at ?? null, ok: true };
}

/** A new PIN: the old one kept as SERVICE-previous, the new one saved, then its hash pushed to every project. */
export async function reset(run: Exec = exec, path = statePath(), projects: readonly string[] = PROJECTS): Promise<State> {
  const prev = await readPin(run);
  if (prev) await savePin(prev, run, `${SERVICE}-previous`);
  const pin = newPin();
  await savePin(pin, run);
  const pushes = await pushHash(await makePinHash(pin), projects, run);
  return writeState({ at: new Date().toISOString(), action: 'reset', pushes }, path);
}

/** The Keychain PIN's hash (fresh salt) pushed again: to new projects, or after a push that failed. */
export async function push(run: Exec = exec, path = statePath(), projects: readonly string[] = PROJECTS): Promise<State> {
  const pin = await readPin(run);
  if (!pin) throw new Error(`no PIN in the Keychain yet (${SERVICE}): reset first`);
  const pushes = await pushHash(await makePinHash(pin), projects, run);
  return writeState({ at: new Date().toISOString(), action: 'push', pushes }, path);
}

export const GUEST_SERVICE = 'ozo-site-guest-pin';

/** A temporary guest code (the owner's choice, given on stdin): kept in the Keychain (GUEST_SERVICE), its hash and
 *  the window's end pushed as GUEST_PIN_HASH and GUEST_EXPIRES. The gate takes it only until then. */
export async function guest(pin: string, hours: number, run: Exec = exec, path = statePath(), projects: readonly string[] = PROJECTS, now = () => new Date(), db: string | null = gateDb()): Promise<State> {
  if (!/^\d{4}$/.test(pin)) throw new Error('a guest code is four digits');
  if (!(hours > 0 && hours <= 24 * 7)) throw new Error('hours: more than 0, at most a week');
  await savePin(pin, run, GUEST_SERVICE);
  const expires = new Date(now().getTime() + hours * 3600_000).toISOString();
  if (db) {
    // Instant: one D1 row that every gate reads on each request, so it is live at once and no deploy is needed.
    const hash = await makePinHash(pin);
    const at = now().toISOString();
    const w = await writeRow(db, hash, expires, at, run, wranglerEnv());
    // The secrets go too: a site whose deploy does not have the D1 binding yet still reads them (and they are the fallback if D1 is down).
    const secrets = [...await pushHash(hash, projects, run, now, 'GUEST_PIN_HASH'), ...await pushHash(expires, projects, run, now, 'GUEST_EXPIRES')];
    const pushes: Push[] = [{ project: 'all', env: 'all', ok: w.ok, at, secret: 'GATE_DB', ...(w.note ? { note: w.note } : {}) }, ...secrets];
    if (!w.ok) return writeState({ at, action: 'guest', pushes, guestExpires: expires }, path);
    return writeState({ at, action: 'guest', pushes, guestExpires: expires, instant: { fp: await fingerprint(hash, expires), at, liveAt: {} } }, path);
  }
  const pushes = [...await pushHash(await makePinHash(pin), projects, run, now, 'GUEST_PIN_HASH'), ...await pushHash(expires, projects, run, now, 'GUEST_EXPIRES')];
  return writeState({ at: now().toISOString(), action: 'guest', pushes, guestExpires: expires }, path);
}

/** End the guest window now: GUEST_EXPIRES moved to a minute ago on every project (the gate stops the code, and ends guest sessions,
 *  as soon as that reaches it), and the code is dropped from the Keychain. */
export async function endGuest(run: Exec = exec, path = statePath(), projects: readonly string[] = PROJECTS, now = () => new Date(), db: string | null = gateDb()): Promise<State> {
  const ended = new Date(now().getTime() - 60_000).toISOString();
  if (db) {
    const at = now().toISOString();
    const w = await writeRow(db, '', ended, at, run, wranglerEnv());
    const secrets = await pushHash(ended, projects, run, now, 'GUEST_EXPIRES');   // sites without the binding yet, and the D1 fallback
    await run(['security', 'delete-generic-password', '-s', GUEST_SERVICE, '-a', ACCOUNT]);
    const pushes: Push[] = [{ project: 'all', env: 'all', ok: w.ok, at, secret: 'GATE_DB', ...(w.note ? { note: w.note } : {}) }, ...secrets];
    return writeState({ at, action: 'guest', pushes, guestExpires: ended, ...(w.ok ? { instant: { fp: await fingerprint('', ended), at, liveAt: {} } } : {}) }, path);
  }
  const pushes = await pushHash(ended, projects, run, now, 'GUEST_EXPIRES');
  await run(['security', 'delete-generic-password', '-s', GUEST_SERVICE, '-a', ACCOUNT]);
  return writeState({ at: now().toISOString(), action: 'guest', pushes, guestExpires: ended }, path);
}

// Owner sign-in (gate/owner.ts): random secrets made here, kept in the Keychain (security -i, stdin) and pushed to the
// Pages projects through stdin. Never printed. The owner key is shared by all three sites (it signs the owner token
// one site hands the others), so it is made once and reused; the enrol code is new each time and lasts minutes.
export const OWNER_KEY_SERVICE = 'ozo-site-owner-key';
export const ENROLL_SERVICE = 'ozo-site-enroll';
export const TOTP_SERVICE = 'ozo-site-totp';
const b64u = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const randomB64u = (n: number) => b64u(crypto.getRandomValues(new Uint8Array(n)));
export function base32(b: Uint8Array): string {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, val = 0, out = '';
  for (const x of b) { val = (val << 8) | x; bits += 8; while (bits >= 5) { out += A[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  return bits ? out + A[(val << (5 - bits)) & 31] : out;
}

export async function readSecret(service: string, run: Exec = exec): Promise<string | null> {
  const r = await run(['security', 'find-generic-password', '-s', service, '-a', ACCOUNT, '-w']);
  const v = r.out.trim();
  return r.code === 0 && /^[A-Za-z0-9_-]{16,}$/.test(v) ? v : null;
}
async function saveSecret(service: string, label: string, value: string, run: Exec = exec): Promise<void> {
  if (!/^[A-Za-z0-9_-]{16,}$/.test(value)) throw new Error('secret: unexpected characters');
  await run(['security', '-i'], { stdin: `add-generic-password -U -s ${service} -a ${ACCOUNT} -l "${label}" -w ${value}\n` });
  if ((await readSecret(service, run)) !== value) throw new Error(`could not save it in the Keychain (${service})`);
}

/** OWNER_TOKEN_KEY: the Keychain's (made once, 32 random bytes) pushed to every project. */
export async function ownerKey(run: Exec = exec, path = statePath(), projects: readonly string[] = PROJECTS): Promise<State> {
  let key = await readSecret(OWNER_KEY_SERVICE, run);
  if (!key) { key = randomB64u(32); await saveSecret(OWNER_KEY_SERVICE, 'ozo sites owner key', key, run); }
  const pushes = await pushHash(key, projects, run, undefined, 'OWNER_TOKEN_KEY');
  return writeState({ at: new Date().toISOString(), action: 'owner-key', pushes }, path);
}

/** A one-time enrol code for the first passkey: 32 random bytes in the Keychain (ENROLL_SERVICE), its SHA-256 and end
 *  time pushed as OWNER_ENROLL_HASH and OWNER_ENROLL_EXPIRES. */
export async function enroll(minutes = 15, run: Exec = exec, path = statePath(), projects: readonly string[] = PROJECTS, now = () => new Date()): Promise<State & { enrollExpires: string }> {
  if (!(minutes > 0 && minutes <= 60)) throw new Error('minutes: more than 0, at most 60');
  const code = randomB64u(32);
  await saveSecret(ENROLL_SERVICE, 'ozo sites passkey enrol code', code, run);
  const hash = b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code))));
  const expires = new Date(now().getTime() + minutes * 60_000).toISOString();
  const pushes = [...await pushHash(hash, projects, run, now, 'OWNER_ENROLL_HASH'), ...await pushHash(expires, projects, run, now, 'OWNER_ENROLL_EXPIRES')];
  return { ...writeState({ at: now().toISOString(), action: 'enroll', pushes }, path), enrollExpires: expires };
}

/** A TOTP seed (20 random bytes, base32) in the Keychain (TOTP_SERVICE), pushed as OWNER_TOTP. Adding it to an
 *  authenticator is a separate step on this Mac (the seed is never printed here). */
export async function totp(run: Exec = exec, path = statePath(), projects: readonly string[] = PROJECTS): Promise<State> {
  const seed = base32(crypto.getRandomValues(new Uint8Array(20)));
  await saveSecret(TOTP_SERVICE, 'ozo sites owner TOTP seed', seed, run);
  const pushes = await pushHash(seed, projects, run, undefined, 'OWNER_TOTP');
  return writeState({ at: new Date().toISOString(), action: 'totp', pushes }, path);
}

/** A new gated site joins the others with the secrets they already share, changing none of them: the Keychain PIN's
 *  hash, the owner key, the existing TOTP seed, and the current guest code with its same end time (only while it is
 *  still open). Everything goes through stdin; nothing is made new and nothing is printed. */
export async function joinSite(projects: readonly string[], run: Exec = exec, path = statePath(), now = () => new Date()): Promise<State> {
  const pin = await readPin(run);
  if (!pin) throw new Error(`no PIN in the Keychain yet (${SERVICE}): reset first`);
  const pushes = [...await pushHash(await makePinHash(pin), projects, run, now)];
  const key = await readSecret(OWNER_KEY_SERVICE, run);
  if (key) pushes.push(...await pushHash(key, projects, run, now, 'OWNER_TOKEN_KEY'));
  const seed = await readSecret(TOTP_SERVICE, run);
  if (seed) pushes.push(...await pushHash(seed, projects, run, now, 'OWNER_TOTP'));
  const expires = readState(path).guestExpires;
  const code = expires && Date.parse(expires) > now().getTime() ? await readPin(run, GUEST_SERVICE) : null;
  if (code && expires) pushes.push(...await pushHash(await makePinHash(code), projects, run, now, 'GUEST_PIN_HASH'), ...await pushHash(expires, projects, run, now, 'GUEST_EXPIRES'));
  return writeState({ at: now().toISOString(), action: 'join', pushes }, path);
}
