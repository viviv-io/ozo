// Layout guard for the Instruments page (pipip, 1440 wide). the owner, 7 Dec 2026: "I don't want to ever lose this".
// Two checks: the order of the blocks top to bottom (cheap, says what moved), then a screenshot of the whole page
// within a small tolerance. The layout is written down in the voice-queue Parcel, "Reference: the Universal Keyboard layout".
// Run: bun run guard    Regenerate the baseline on purpose: bun run guard:update (look at the pictures first).
import { expect, test, type Page } from '@playwright/test';

async function open(page: Page) {
  await page.addInitScript(() => { try { localStorage.clear(); } catch { /* none */ } });
  await page.goto('/#/instruments/pipip');
  await expect(page.getByRole('heading', { level: 1, name: 'pipip' })).toBeVisible();
  await expect(page.getByText('Loading pipip')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText('Dials')).toBeVisible();
  await page.waitForTimeout(800);
}

const top = async (page: Page, loc: ReturnType<Page['locator']>) => (await loc.first().boundingBox())!.y;

test('the blocks come in the agreed order', async ({ page }) => {
  await open(page);
  const order: [string, ReturnType<Page['locator']>][] = [
    ['breadcrumb', page.getByRole('link', { name: 'Instruments', exact: true }).last()],
    ['title', page.getByRole('heading', { level: 1, name: 'pipip' })],
    ['description', page.getByText('The keygen chip voices on the keys')],
    ['instrument row', page.getByText('Instrument', { exact: true }).first()],
    ['tunes', page.getByText('Tunes', { exact: true }).first()],
    ['space', page.getByText('Space', { exact: true }).first()],
    ['keyboard', page.getByRole('region', { name: 'Keyboard' })],
    ['octave', page.getByText('Octave', { exact: true }).first()],
    ['sustain', page.getByText('Sustain', { exact: true }).first()],
    ['all notes off', page.getByRole('button', { name: 'All notes off' })],
    ['capture', page.getByText('Allow capture').first()],
    ['controls', page.getByRole('heading', { name: 'pipip controls' })],
  ];
  const ys: number[] = [];
  for (const [, loc] of order) ys.push(await top(page, loc));
  order.forEach(([name], i) => { if (i > 0) expect(ys[i], `${name} sits below ${order[i - 1]![0]}`).toBeGreaterThanOrEqual(ys[i - 1]! - 1); });
  // The Output scope is at the top right, beside the title block.
  const scope = await page.getByText('Output', { exact: true }).first().boundingBox();
  const title = await page.getByRole('heading', { level: 1, name: 'pipip' }).boundingBox();
  expect(scope!.x).toBeGreaterThan(title!.x + 300);
  expect(scope!.y).toBeLessThan(ys[3]!);
  // The pad section starts folded, so it adds only its slim handle.
  await expect(page.getByRole('button', { name: 'Pads' })).toBeVisible();
});

test('the page looks the same', async ({ page }) => {
  // A tall window, so the whole page is in one picture (the app scrolls inside its own frame).
  await page.setViewportSize({ width: 1440, height: 2600 });
  await open(page);
  // Moving or live things are hidden, not compared: the background field, the scopes and the meters keep their space.
  await page.addStyleTag({ content: 'canvas, [role="meter"] { visibility: hidden !important; } *, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }' });
  await page.waitForTimeout(300);
  await expect(page).toHaveScreenshot('instruments-pipip-1440.png', { fullPage: true });
});
