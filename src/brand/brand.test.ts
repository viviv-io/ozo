import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import BRAND from '../../brand.json';

// The name is ozo, in public and in code. The marks are one swappable spot: three files in src/brand.
test('brand: ozo everywhere', () => {
  expect(BRAND.name).toBe('ozo');
  expect(BRAND.title).toBe('ozo');
  expect('codename' in BRAND).toBe(false);
  expect(BRAND.domain).toBe('ozo.viviv.io');
});

test('brand: the marks are there and are SVG', () => {
  for (const f of ['mark-small.svg', 'mark-display.svg', 'mark-display-idle.svg', 'favicon.svg']) {
    const p = join(import.meta.dir, f);
    expect(existsSync(p)).toBe(true);
    expect(readFileSync(p, 'utf8').trimStart().startsWith('<svg')).toBe(true);
  }
});

test('brand: the page title and tab icon say ozo', () => {
  const html = readFileSync(join(import.meta.dir, '../../index.html'), 'utf8');
  expect(html).toContain('<title>ozo</title>');
  expect(html).toContain('/src/brand/favicon.svg');
});

test('brand: the rail logo turns, and stands still under Reduce Motion', () => {
  const svg = readFileSync(join(import.meta.dir, 'mark-display-idle.svg'), 'utf8');
  expect(svg).toContain('animation:oz-spin');
  expect(svg).toContain('@media (prefers-reduced-motion:reduce){*{animation:none!important}');
});
