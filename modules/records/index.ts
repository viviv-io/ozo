// Records (dev build only, #/command/records): setup facts the owner keeps for viviv (domains, DNS, services, where things
// live), one JSON file per record in ~/singularity/viviv/personal/records (README there has the shape).
// Privacy, in order:
//   1. Every file is validated; a file that is not a record serves its name and the reason only.
//   2. Every fact goes through looksSecret(): a value that looks like a key, token or password is withheld and the page
//      shows a warning row instead. Public DNS values (DKIM CNAME targets, verification TXT) pass when the label says
//      DNS, CNAME, TXT, MX and the like.
//   3. Secrets only ever name their Keychain service. The server asks the Keychain whether the item exists
//      (`security find-generic-password -s <service>`, never -w or -g, output thrown away, exit code only), never for
//      the value. Any other field on a secret entry (a pasted value) is dropped and warned about.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { Fact, Problem, RecordView, Records, SecretRef } from './types';

export const recordsDir = (home = homedir()) => process.env.OZO_RECORDS_DIR || join(home, 'singularity', 'viviv', 'personal', 'records');
const MAX_BYTES = 256 * 1024;

/* The secret check ---------------------------------------------------------------------------------------------- */

/** Labels that mark a DNS record (its value is public by nature). */
const DNS_LABEL = /\b(dns|cname|txt|mx|spf|dkim|dmarc|ns|srv|caa|aaaa|a record|ptr|domainkey)\b|_domainkey/i;
/** Labels that say the value is secret. `_domainkey` is a DNS name, not a key, so it is taken out first. */
const SECRET_LABEL = /key|token|passw|passphrase|secret|credential|bearer|private|\bpin\b|\botp\b|recovery|seed|cookie|session|auth|signature|\bsig\b/i;
/** Prefixes and shapes of real keys: always withheld, DNS label or not. */
const KEY_SHAPES: [RegExp, string][] = [
  [/\bsk-[A-Za-z0-9_-]{8,}/, 'starts like an API key (sk-)'],
  [/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/, 'starts like a payment key'],
  [/\blive_[A-Za-z0-9_]{8,}/, 'starts like a stream key (live_)'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/, 'starts like a GitHub token'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/, 'starts like a Slack token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'looks like an AWS key'],
  [/\bAIza[0-9A-Za-z_-]{30,}/, 'looks like a Google key'],
  [/\bhf_[A-Za-z0-9]{20,}/, 'starts like a Hugging Face token'],
  [/\b(?:npm|pypi)-?_?[A-Za-z0-9]{30,}/, 'starts like a package registry token'],
  [/\btskey-[A-Za-z0-9-]{10,}/, 'starts like a Tailscale key'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}/, 'looks like a JWT'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'is a private key'],
  [/\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i, 'is a URL with a password in it'],
  [/[?&](?:key|token|secret|password|sig|signature|access_token|api_key|apikey)=[^&\s]{6,}/i, 'is a URL with a key in it'],
  [/\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]{16,}/i, 'is an auth header'],
];

/** Bits per character. */
export function entropy(s: string): number {
  const n = new Map<string, number>();
  for (const c of s) n.set(c, (n.get(c) ?? 0) + 1);
  let h = 0;
  for (const k of n.values()) { const p = k / s.length; h -= p * Math.log2(p); }
  return h;
}
/** Runs of key-like characters in a value (split on spaces, dots, slashes and punctuation). */
const runs = (v: string) => v.split(/[\s.,;:"'`()<>/\\@|]+/).filter(Boolean);
const mixed = (t: string) => /[0-9]/.test(t) && /[A-Za-z]/.test(t);
/** A long random-looking run: 32+ characters, letters and digits, high entropy. */
const randomRun = (t: string) => t.length >= 32 && /^[A-Za-z0-9+_=-]+$/.test(t) && mixed(t) && entropy(t) >= 3.5;
/** A shorter random-looking run next to a secret label: 16+ characters, letters and digits. */
const tokenRun = (t: string) => t.length >= 16 && /^[A-Za-z0-9+_=-]+$/.test(t) && mixed(t) && entropy(t) >= 3;

/** Why a fact must be withheld, or null when it may be served. */
export function looksSecret(label: string, value: string): string | null {
  for (const [re, why] of KEY_SHAPES) if (re.test(value)) return `Withheld: the value ${why}.`;
  const dns = DNS_LABEL.test(label) && !SECRET_LABEL.test(label.replace(/_?domainkey/gi, ''));
  if (dns) return null; // public DNS: verification hashes and DKIM targets are meant to be seen
  const words = runs(value);
  if (SECRET_LABEL.test(label) && words.some(tokenRun)) return 'Withheld: a long random value next to a secret label (key, token, password, secret). Keep it in the Keychain.';
  if (words.some(randomRun)) return 'Withheld: a long high-entropy value that may be a key. If it is public DNS, say so in the label (DNS, CNAME, TXT, MX).';
  return null;
}
export const isDnsLabel = (label: string) => DNS_LABEL.test(label) && !SECRET_LABEL.test(label.replace(/_?domainkey/gi, ''));

/* The Keychain probe -------------------------------------------------------------------------------------------- */

const SERVICE = /^[A-Za-z0-9][\w.@+-]{0,127}$/;
/** The exact arguments the existence check runs: attributes only, never -w (print the password) or -g (show it). */
export const probeArgs = (service: string) => ['security', 'find-generic-password', '-s', service];
export type Probe = (service: string) => boolean | null;
/** Real probe: exit code only; stdout and stderr are discarded, so not even the account name is read. */
export const keychainProbe: Probe = (service) => {
  if (process.platform !== 'darwin' || !SERVICE.test(service)) return null;
  try {
    const r = Bun.spawnSync(probeArgs(service), { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' });
    return r.exitCode === 0;
  } catch { return null; }
};
let probe: Probe = keychainProbe;
/** Tests swap the probe. */
export const setProbe = (p: Probe) => { probe = p; cache.clear(); };
const cache = new Map<string, { at: number; v: boolean | null }>();
const present = (service: string) => {
  const hit = cache.get(service);
  if (hit && Date.now() - hit.at < 30_000) return hit.v;
  const v = SERVICE.test(service) ? probe(service) : null;
  cache.set(service, { at: Date.now(), v });
  return v;
};

/* Validation ---------------------------------------------------------------------------------------------------- */

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : null);
/** Free text (title, status, notes) with anything key-like cut out. */
function cleanText(t: string, warnings: string[], what: string): string {
  const why = looksSecret(what, t);
  if (!why) return t;
  warnings.push(`The ${what} was not shown: it ${why.replace(/^Withheld: (the value )?/, '').replace(/\.$/, '')}.`);
  return '';
}

export function parseRecord(text: string, file: string, ask: (s: string) => boolean | null = present): RecordView | Problem {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { file, error: 'Not valid JSON.' }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { file, error: 'Not a JSON object.' };
  const r = raw as Record<string, unknown>;
  const id = str(r.id, 64), title = str(r.title, 160), kind = str(r.kind, 40), updated = str(r.updated, 10), status = str(r.status, 240);
  if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id)) return { file, error: 'id must be lower case letters, digits and dashes.' };
  if (!title) return { file, error: 'title is missing.' };
  if (!kind) return { file, error: 'kind is missing.' };
  if (!updated || !/^\d{4}-\d{2}-\d{2}$/.test(updated)) return { file, error: 'updated must be a date (YYYY-MM-DD).' };
  if (status === null) return { file, error: 'status is missing.' };
  if (!Array.isArray(r.facts)) return { file, error: 'facts must be a list.' };
  if (r.secrets !== undefined && !Array.isArray(r.secrets)) return { file, error: 'secrets must be a list.' };
  if (r.notes !== undefined && typeof r.notes !== 'string') return { file, error: 'notes must be text.' };
  const warnings: string[] = [];
  const facts: Fact[] = [];
  for (const [i, f] of (r.facts as unknown[]).entries()) {
    const o = (f && typeof f === 'object' ? f : {}) as Record<string, unknown>;
    const label = str(o.label, 120), value = typeof o.value === 'string' ? o.value.trim() : null;
    if (!label || value === null) return { file, error: `fact ${i + 1} needs a label and a text value.` };
    const dns = isDnsLabel(label);
    const why = value.length > 4096 ? 'Withheld: the value is too long to show.' : looksSecret(label, value);
    facts.push(why ? { label, withheld: why, dns } : { label, value, dns });
  }
  const secrets: SecretRef[] = [];
  for (const [i, s] of ((r.secrets as unknown[] | undefined) ?? []).entries()) {
    const o = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
    const what = str(o.what, 120), service = str(o.keychain_service, 128);
    if (!what || !service) return { file, error: `secret ${i + 1} needs what and keychain_service.` };
    const extra = Object.keys(o).filter((k) => k !== 'what' && k !== 'keychain_service');
    if (extra.length) warnings.push(`Secret "${what}" had other fields (${extra.map((k) => k.slice(0, 24)).join(', ')}) that were not shown. Values belong in the Keychain only: remove them from the file.`);
    if (!SERVICE.test(service)) { warnings.push(`Secret "${what}" has a Keychain service name that is not plain letters, digits, dots and dashes, so it was not checked.`); secrets.push({ what, service: service.replace(/[^\w.@+-]/g, '?'), present: null }); continue; }
    secrets.push({ what, service, present: ask(service) });
  }
  return {
    id, kind, updated, file,
    title: cleanText(title, warnings, 'title') || id,
    status: cleanText(status, warnings, 'status'),
    notes: cleanText(str(r.notes, 2000) ?? '', warnings, 'notes'),
    facts, secrets, warnings,
  };
}

const isProblem = (x: RecordView | Problem): x is Problem => 'error' in x && !('facts' in x);

/** Every record in the folder, newest first. Read at request time. */
export function records(dir = recordsDir()): Records {
  const out: Records = { dir: dir.replace(homedir(), '~'), records: [], problems: [], keychain: process.platform === 'darwin' };
  let names: string[] = [];
  try { names = readdirSync(dir).filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort(); } catch { return out; }
  for (const n of names) {
    const file = basename(n), path = join(dir, n);
    try {
      const st = statSync(path);
      if (!st.isFile()) continue;
      if (st.size > MAX_BYTES) { out.problems.push({ file, error: 'Too big to be a record (over 256 KB).' }); continue; }
      const r = parseRecord(readFileSync(path, 'utf8'), file);
      if (isProblem(r)) out.problems.push(r); else out.records.push(r);
    } catch { out.problems.push({ file, error: 'Could not be read.' }); }
  }
  out.records.sort((a, b) => b.updated.localeCompare(a.updated) || a.title.localeCompare(b.title));
  return out;
}
