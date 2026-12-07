// Every tool that makes sound or pictures has capture: each route and each demo page is in the registry
// (sources.ts), and every "mounted" file really mounts it. A new tool fails here until it mounts capture (one line:
// <CaptureMount tool=… name=… nodes={() => …} />) or says why not.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { CAPTURE_SOURCES, ROUTE_TOOL } from './sources';

const APP = join(import.meta.dir, '../..');
const MARK = /useCapture\(|<CaptureMount\b|<BusCapture\b|<HoloCapture\b|<VideoCaptureBar\b|<CaptureBar\b|<SynthDemo\b/;
const read = (p: string) => readFileSync(join(APP, p), 'utf8');

function demos(dir = join(APP, 'modules'), out: string[] = []): string[] {
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (d.name === 'node_modules' || d.name.startsWith('.')) continue;
    const p = join(dir, d.name);
    if (d.isDirectory()) demos(p, out);
    else if (d.name === 'demo.html') out.push(relative(APP, p));
  }
  return out;
}

describe('capture coverage', () => {
  test('every mounted entry really mounts capture', () => {
    for (const e of CAPTURE_SOURCES.filter((x) => x.status === 'mounted')) {
      expect(e.files?.length, e.id).toBeGreaterThan(0);
      for (const f of e.files!) expect(MARK.test(read(f)), `${e.id}: ${f}`).toBe(true);
    }
  });

  test('every route is in the registry', () => {
    const routes = [...read('src/routes.tsx').matchAll(/path: '([^']+)'/g)].map((m) => m[1]!);
    expect(routes.length).toBeGreaterThan(10);
    const ids = new Set(CAPTURE_SOURCES.map((e) => e.id));
    const missing = routes.filter((p) => !ids.has(ROUTE_TOOL[p] ?? `route:${p}`));
    expect(missing).toEqual([]);
  });

  test('every demo page that makes sound mounts capture', () => {
    const missing: string[] = [];
    for (const html of demos()) {
      const dir = join(APP, dirname(html));
      if (dirname(html).startsWith('modules/ozo-fm')) continue; // the fm demo: registry entry 'ozo-fm'
      const srcs = readdirSync(dir).filter((f) => /\.tsx$/.test(f) && !f.includes('.test.')).map((f) => readFileSync(join(dir, f), 'utf8'));
      if (!srcs.some((s) => MARK.test(s))) missing.push(html);
    }
    expect(missing).toEqual([]);
  });

  test('handed and planned entries are named, so the gaps are visible', () => {
    const open = CAPTURE_SOURCES.filter((e) => e.status === 'handed' || e.status === 'planned');
    for (const e of open) if (e.files) for (const f of e.files) expect(existsSync(join(APP, f)), f).toBe(e.status === 'handed');
    console.log(`capture: ${CAPTURE_SOURCES.filter((e) => e.status === 'mounted').length} mounted; still open: ${open.map((e) => `${e.id} (${e.status})`).join(', ')}`);
  });
});
