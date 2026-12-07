// Older phones: the tier each kind of device gets, the strain watch, and the first script that keeps a too-old
// browser off a blank page.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { pickTier, Strain, type Caps } from './tier';

const NEW: Caps = { audio: true, worklet: true, webgl2: true, webgl1: true, offscreen: true, wasm: true, wasmSimd: true, sab: false, isolated: false, cores: 8, memory: 8 };

describe('tiers', () => {
  test('a current phone or computer: full (SIMD, SharedArrayBuffer and OffscreenCanvas are not needed)', () => {
    expect(pickTier(NEW).tier).toBe('full');
    expect(pickTier({ ...NEW, wasmSimd: false, wasm: false, sab: false, offscreen: false, memory: null, cores: null }).tier).toBe('full');
  });
  test('older or smaller devices: lite, with the reasons', () => {
    expect(pickTier({ ...NEW, webgl2: false }).why[0]).toMatch(/WebGL 1 only/);
    expect(pickTier({ ...NEW, webgl2: false, webgl1: false }).tier).toBe('lite');
    expect(pickTier({ ...NEW, cores: 2 }).tier).toBe('lite');
    expect(pickTier({ ...NEW, memory: 2 }).tier).toBe('lite');
  });
  test('no AudioWorklet (Safari 14.0 to 14.4) or no Web Audio: the friendly page', () => {
    expect(pickTier({ ...NEW, worklet: false }).tier).toBe('none');
    expect(pickTier({ ...NEW, audio: false, worklet: false }).tier).toBe('none');
    expect(pickTier({ ...NEW, worklet: false }, 'full').tier).toBe('none');
  });
  test('?tier= forces lite or full for testing, never past what the device has', () => {
    expect(pickTier(NEW, 'lite').tier).toBe('lite');
    expect(pickTier({ ...NEW, cores: 2 }, 'full').tier).toBe('full');
  });
  test('strain steps down once, after enough bad samples in the window', () => {
    const s = new Strain(3, 1000);
    expect(s.hit(0)).toBe(false);
    expect(s.hit(2000)).toBe(false);
    expect(s.hit(2100)).toBe(false);
    expect(s.hit(2200)).toBe(true);
    expect(s.hit(2300)).toBe(false);
  });
});

describe('boot.js, the first script', () => {
  const src = readFileSync(resolve(import.meta.dir, 'public/boot.js'), 'utf8');
  const html = readFileSync(resolve(import.meta.dir, 'index.html'), 'utf8');
  test('is plain ES5 (no arrows, let, const, classes or template strings), so a too-old browser still runs it', () => {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/=>|\blet\b|\bconst\b|\bclass\b|`/);
  });
  test('runs before the page, and the dark fallback page is in the HTML (hidden) with the versions that work', () => {
    expect(html.indexOf('/boot.js')).toBeGreaterThan(-1);
    expect(html.indexOf('/boot.js')).toBeLessThan(html.indexOf('main.tsx'));
    expect(html).toMatch(/<div id="fm-fallback" hidden[^>]*background:#05050a/);
    expect(html).toContain('iOS 14.5');
    expect(html).toContain('Chrome 80');
  });
  test('fills what Chrome 80 and Safari 14.1 lack, and shows the fallback on a parse error', () => {
    let onError: ((e: { message: string }) => void) | null = null;
    const els: Record<string, { hidden?: boolean; textContent?: string; style: Record<string, string>; firstChild?: unknown }> = { 'fm-fallback': { hidden: true, style: {} }, 'fm-fallback-why': { style: {} }, root: { style: {} } };
    class Ctx { path: string[] = []; moveTo() { this.path.push('m'); } arcTo() { this.path.push('a'); } closePath() { this.path.push('z'); } }
    const win: Record<string, unknown> = {
      addEventListener: (k: string, f: (e: { message: string }) => void) => { if (k === 'error') onError = f; },
      CanvasRenderingContext2D: Ctx,
    };
    // A fresh realm without the modern calls, as an old browser has.
    runInNewContext(`delete String.prototype.replaceAll; delete Array.prototype.at; delete Object.hasOwn; ${src}`, {
      window: win, document: { readyState: 'complete', getElementById: (id: string) => els[id] ?? null, addEventListener() {} }, setTimeout: () => 0,
    });
    expect(typeof win.__fmFallback).toBe('function');
    const c = new Ctx() as Ctx & { roundRect(x: number, y: number, w: number, h: number, r: number): void };
    c.roundRect(0, 0, 10, 10, 2);
    expect(c.path.join('')).toBe('maaaaz');
    expect(typeof win.structuredClone).toBe('function');
    onError!({ message: 'SyntaxError: Unexpected token \'.\'' });
    expect(els['fm-fallback']!.hidden).toBe(false);
    expect(els['fm-fallback-why']!.textContent).toContain('could not read the page');
  });
});
