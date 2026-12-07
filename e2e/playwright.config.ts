// The layout guard's setup. It looks at a running ozo page (OZO_URL, default the dev server on 5851); when nothing
// answers it starts Vite itself. Chromium only, 1440 wide, Reduce Motion on, no sound ever.
import { defineConfig } from '@playwright/test';

const url = process.env.OZO_URL ?? 'http://127.0.0.1:5851';
export default defineConfig({
  testDir: '.',
  testMatch: '*.guard.ts',
  timeout: 60_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  snapshotPathTemplate: '{testDir}/baseline/{arg}{ext}',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.02, animations: 'disabled' } },
  use: {
    baseURL: url,
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    colorScheme: 'dark',
    browserName: 'chromium',
    launchOptions: { args: ['--mute-audio', '--autoplay-policy=user-gesture-required'] },
  },
  webServer: process.env.OZO_URL ? undefined : {
    command: 'bun --bun vite --port 5851 --host 127.0.0.1',
    cwd: '..',
    url,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
