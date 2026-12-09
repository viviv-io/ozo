import { describe, expect, test } from 'bun:test';
import { ABOUT_COPY, CHANNEL_PANELS, SITE_COPY, SITE_LINKS, SITE_URLS, panelsMarkdown } from './siteDetails';

describe('streaming site About / Site copy', () => {
  test('names ozo by viviv, generative synth/MIDI stations, and both sites', () => {
    expect(ABOUT_COPY).toContain('Built on ozo by viviv');
    expect(ABOUT_COPY).toMatch(/synth and MIDI/i);
    expect(ABOUT_COPY).toContain('ozo.viviv.io');
    expect(ABOUT_COPY).toContain('viviv.io');
    expect(SITE_COPY.split('\n')).toEqual([...SITE_LINKS]);
    expect(SITE_URLS).toEqual(['https://ozo.viviv.io', 'https://viviv.io']);
  });

  test('channel panels include About and Site for Streams paste', () => {
    expect(CHANNEL_PANELS.map((p) => p.title)).toEqual(['About', 'Site', 'Music', 'Credits', 'Support']);
    expect(CHANNEL_PANELS[0]!.text).toBe(ABOUT_COPY);
    expect(CHANNEL_PANELS[1]!.text).toBe(SITE_COPY);
  });

  test('panels markdown keeps Twitch paste shape', () => {
    const md = panelsMarkdown(1000);
    expect(md).toContain('## About');
    expect(md).toContain(ABOUT_COPY);
    expect(md).toContain('## Music');
    expect(md).toContain('## Support');
  });
});
