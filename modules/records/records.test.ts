// Records: the secret check, the API never carrying a Keychain value, and the route being dev-only and loopback-only.
// Key-like strings are built from pieces so this file itself scans clean.
import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { entropy, isDnsLabel, looksSecret, parseRecord, probeArgs, records, setProbe, keychainProbe } from './index';
import { routes } from './routes';

const j = (...p: string[]) => p.join('');
const RAND = j('Q7f9xK2m', 'Lp4ZrT8v', 'Wb3NsY6d', 'Hc1GjE5u'); // 32 mixed, high entropy
const HEX40 = j('86dc83ba89e7a0fd', 'b8811b589df2cf7d', 'e8076fae');
const B32 = j('d2mdlojvz7735zw6hl4kt', 'mebi5gzuyezuluxpepixdd6t5odhspqa');

afterAll(() => setProbe(keychainProbe));

test('blocks API-key-like values', () => {
  expect(looksSecret('Anthropic', j('sk', '-ant-api03-', RAND))).toMatch(/API key/);
  expect(looksSecret('Twitch', j('live', '_123456789_', RAND.slice(0, 20)))).toMatch(/stream key/);
  expect(looksSecret('Payments', j('sk', '_live_', RAND))).toMatch(/payment key/);
  expect(looksSecret('Repo', j('gh', 'p_', RAND, 'abcd'))).toMatch(/GitHub/);
  expect(looksSecret('Cloud', j('AK', 'IA', 'ABCDEFGHIJKLMNOP'))).toMatch(/AWS/);
  expect(looksSecret('Session', j('ey', 'JhbGciOiJIUzI1', '.ey', 'JzdWIiOiIxMjM0'))).toMatch(/JWT/);
  expect(looksSecret('Hook', j('https://user:', 'hunter22', '@example.com/x'))).toMatch(/password/);
  expect(looksSecret('Feed', j('https://example.com/f?', 'token=', 'abc123def456'))).toMatch(/key in it/);
  expect(looksSecret('Login', j('-----BEGIN ', 'RSA PRIVATE KEY-----'))).toMatch(/private key/);
});

test('blocks long random values next to secret labels, and high-entropy values anywhere outside DNS', () => {
  expect(looksSecret('Stream key', j('a1b2c3d4', 'e5f6g7h8z9'))).toMatch(/secret label/);
  expect(looksSecret('API token', RAND.slice(0, 20))).toMatch(/secret label/);
  expect(looksSecret('Password', j('Corr3ct', 'Horse9Battery'))).toMatch(/secret label/);
  expect(looksSecret('Some value', RAND)).toMatch(/high-entropy/);
  expect(looksSecret('Verification', HEX40)).toMatch(/high-entropy/); // no DNS word in the label: withheld
  expect(entropy(RAND)).toBeGreaterThan(3.5);
});

test('allows public DNS values when the label says DNS, CNAME, TXT, MX', () => {
  expect(looksSecret('TXT @ (verification)', `protonmail-verification=${HEX40}`)).toBeNull();
  expect(looksSecret('CNAME protonmail._domainkey', `protonmail.domainkey.${B32}.domains.proton.ch`)).toBeNull();
  expect(looksSecret('MX @ 10', 'mail.protonmail.ch')).toBeNull();
  expect(looksSecret('TXT @ (SPF)', 'v=spf1 include:_spf.protonmail.ch ~all')).toBeNull();
  expect(looksSecret('TXT _dmarc', 'v=DMARC1; p=quarantine')).toBeNull();
  expect(looksSecret('DNS host', 'Cloudflare (ns.cloudflare.com)')).toBeNull();
  expect(isDnsLabel('CNAME protonmail._domainkey')).toBe(true);
  // A DNS label never lets a real key through, and a secret word beside DNS still counts.
  expect(looksSecret('TXT @', j('sk', '-', RAND))).not.toBeNull();
  expect(looksSecret('TXT api token', RAND)).not.toBeNull();
  // Ordinary facts pass.
  expect(looksSecret('Quick stream script', 'project-repo/Tools/ozo/station-quick/quick-live.sh')).toBeNull();
  expect(looksSecret('Domain', 'viviv.io')).toBeNull();
});

test('the Keychain probe asks only whether an item exists, never for its value', () => {
  const a = probeArgs('ozo-twitch-stream-key');
  expect(a).toEqual(['security', 'find-generic-password', '-s', 'ozo-twitch-stream-key']);
  expect(a).not.toContain('-w');
  expect(a).not.toContain('-g');
  const src = readFileSync(join(import.meta.dir, 'index.ts'), 'utf8');
  expect(src).not.toMatch(/['"]-w['"]|['"]-g['"]|find-internet-password|dump-keychain/);
  expect(src).toMatch(/stdout: 'ignore', stderr: 'ignore'/);
});

const dir = mkdtempSync(join(tmpdir(), 'ozo-records-'));
const KEYCHAIN_VALUE = j('kc', '-VALUE-', RAND);
const PASTED = j('live', '_998877_', RAND);
writeFileSync(join(dir, 'mail.json'), JSON.stringify({
  id: 'mail', title: 'Mail on a domain', kind: 'dns', updated: '2026-12-06', status: 'in progress',
  facts: [
    { label: 'TXT @ (verification)', value: `protonmail-verification=${HEX40}` },
    { label: 'Stream key', value: PASTED },
    { label: 'Domain', value: 'example.org' },
  ],
  secrets: [
    { what: 'Twitch stream key', keychain_service: 'ozo-twitch-stream-key', value: PASTED },
    { what: 'Missing one', keychain_service: 'nope-missing' },
  ],
  notes: `old key was ${j('sk', '-', RAND)}`,
  password: KEYCHAIN_VALUE,
}));
writeFileSync(join(dir, 'broken.json'), `{"id":"x","facts":"${PASTED}"`);
writeFileSync(join(dir, 'bad-shape.json'), JSON.stringify({ id: 'Bad Id', title: 'x', kind: 'k', updated: '2026-12-06', status: '', facts: [], note: PASTED }));

test('records: validated, secrets withheld, Keychain only as present or missing, nothing secret in the JSON', () => {
  // A probe that "knows" a value: the API must still only say present or missing.
  setProbe((s) => (s === 'ozo-twitch-stream-key' ? true : false));
  const r = records(dir);
  const out = JSON.stringify(r);
  expect(out).not.toContain(KEYCHAIN_VALUE);
  expect(out).not.toContain(PASTED);
  expect(out).not.toContain(RAND);
  expect(r.problems.map((p) => p.file).sort()).toEqual(['bad-shape.json', 'broken.json']);
  const m = r.records[0];
  expect(m.facts[0].value).toContain(HEX40);
  expect(m.facts[0].dns).toBe(true);
  expect(m.facts[1].value).toBeUndefined();
  expect(m.facts[1].withheld).toMatch(/Withheld/);
  expect(m.secrets).toEqual([
    { what: 'Twitch stream key', service: 'ozo-twitch-stream-key', present: true },
    { what: 'Missing one', service: 'nope-missing', present: false },
  ]);
  expect(Object.keys(m.secrets[0]).sort()).toEqual(['present', 'service', 'what']);
  expect(m.notes).toBe('');
  expect(m.warnings.join(' ')).toMatch(/other fields \(value\)/);
  expect(m.warnings.join(' ')).toMatch(/notes was not shown/);
});

test('parseRecord refuses files without the record shape', () => {
  expect(parseRecord('nope', 'a.json')).toEqual({ file: 'a.json', error: 'Not valid JSON.' });
  expect(parseRecord('[]', 'a.json')).toMatchObject({ error: 'Not a JSON object.' });
  expect(parseRecord(JSON.stringify({ id: 'a', title: 't', kind: 'k', updated: 'today', status: '', facts: [] }), 'a.json')).toMatchObject({ error: expect.stringMatching(/updated/) });
  expect(parseRecord(JSON.stringify({ id: 'a', title: 't', kind: 'k', updated: '2026-12-06', status: '', facts: [{ label: 'x' }] }), 'a.json')).toMatchObject({ error: expect.stringMatching(/fact 1/) });
});

const ctx = (p: string, host = '127.0.0.1', m = 'GET') => {
  const url = new URL(`http://${host}:47137${p}`);
  return { req: new Request(url, { method: m }), url, p: url.pathname, q: url.searchParams, m };
};

test('the route is GET only, loopback only, and answers only /api/records', async () => {
  process.env.OZO_RECORDS_DIR = dir;
  setProbe(() => false);
  try {
    expect(await routes(ctx('/api/other'))).toBeNull();
    expect((await routes(ctx('/api/records', '127.0.0.1', 'POST')))!.status).toBe(405);
    expect((await routes(ctx('/api/records', '192.168.1.20')))!.status).toBe(403);
    expect((await routes(ctx('/api/records', 'example.com')))!.status).toBe(403);
    const ok = (await routes(ctx('/api/records')))!;
    expect(ok.status).toBe(200);
    const body = await ok.text();
    expect(body).not.toContain(PASTED);
    expect(JSON.parse(body).records.length).toBe(1);
  } finally { delete process.env.OZO_RECORDS_DIR; }
});

test('dev only: the server and the page load records only behind DEV / __OZO_DEV__', () => {
  const root = join(import.meta.dir, '..', '..');
  const server = readFileSync(join(root, 'server', 'index.ts'), 'utf8');
  expect(server).not.toMatch(/^import[^\n]*modules\/records/m); // never a static import
  for (const line of server.split('\n').filter((l) => l.includes('modules/records'))) expect(line).toMatch(/\bDEV \? await import\(/);
  const page = readFileSync(join(root, 'src', 'pages', 'command', 'Root.tsx'), 'utf8');
  expect(page).not.toMatch(/^import[^\n]*records/m);
  for (const line of page.split('\n').filter((l) => /import\('\.\/records/.test(l))) expect(line).toMatch(/__OZO_DEV__ \? lazy\(/);
});
