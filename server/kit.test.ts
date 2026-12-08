// The server kit is a contract with starfield's server (viviv-io/starfield server/): these names must stay.
import { describe, expect, test } from 'bun:test';
import * as kit from './kit';
import * as jobs from '../modules/runner/jobs';

const NAMES = ['APP', 'DEV', 'SANDBOX', 'allJobs', 'body', 'cachedCheckout', 'configFile', 'HEALTH_FILE', 'PING_MS', 'fail', 'gateDb', 'hostsOf', 'jobRoutes', 'json', 'listening', 'loadCfg', 'loopback', 'ownerHere', 'ownerWrite', 'parseCsv', 'ping', 'pinStatePath', 'probeAll', 'readCsv', 'readPinState', 'readSecret', 'readStationConfig', 'refuseStream', 'running', 'settings', 'sitePin', 'start', 'tailnetRoutes'];

const ctx = (p: string, m = 'GET') => { const url = new URL(`http://127.0.0.1${p}`); return { req: new Request(url, { method: m }), url, p, q: url.searchParams, m }; };

describe('server kit', () => {
  test('exports every name starfield uses', () => { for (const n of NAMES) expect(kit).toHaveProperty(n); });
  test('job routes: a run this process does not have falls through with pass, and is a 404 otherwise', async () => {
    expect(await kit.jobRoutes(ctx('/api/jobs/987654'), 'pass')).toBeNull();
    expect((await kit.jobRoutes(ctx('/api/jobs/987654')))?.status).toBe(404);
    expect(await kit.jobRoutes(ctx('/api/other'))).toBeNull();
  });
  test('job routes: a run this process started answers', async () => {
    const job = jobs.start('kit-test', 'kit test', ['true'], '/');
    const res = await kit.jobRoutes(ctx(`/api/jobs/${job.id}`), 'pass');
    expect(res?.status).toBe(200);
    expect(((await res!.json()) as { tool: string }).tool).toBe('kit-test');
  });
});
