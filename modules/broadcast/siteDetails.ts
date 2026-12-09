// Streaming-site About / Site copy for Twitch (and YouTube) channel panels: one source for the Streams page
// (Viewer commands → paste blocks) and tools/stream-commands.ts → Docs/twitch/panels.md. Pure and Node-free so
// Vite HMR on :5847 can show edits without restarting the encoder.
export const SITE_LINKS = ['ozo.viviv.io', 'viviv.io'] as const;
export const SITE_URLS = SITE_LINKS.map((h) => `https://${h}`);

/** Short website / “Site” field: both public homes. */
export const SITE_COPY = SITE_LINKS.join('\n');

/** Channel About panel body (Twitch About → Edit panels → About). */
export const ABOUT_COPY = [
  'Built on ozo by viviv. Stations are generative through our own synth and MIDI tech.',
  '',
  'A 24/7 station of music and visuals, made live as it plays. Generative textures, original tracks and Holo visuals, all day and all night.',
  '',
  'Pull up a chair, steer it from chat, or just leave it on.',
  '',
  ...SITE_LINKS,
].join('\n');

export const MUSIC_COPY = [
  'Original music made live with ozo by viviv. Stations generate through our own synth and MIDI tech.',
  '',
  "Between tracks, ozo's Generate plays: endless music written as it goes. Nothing here is borrowed: every track and every sound on air is original.",
].join('\n');

export const CREDITS_COPY = [
  'Music and visuals: ozo by viviv.',
  '',
  'Some visuals are open-licensed looks by other artists. Each one is credited on screen while it plays, and in the stream description.',
].join('\n');

export const SUPPORT_COPY = [
  'Following and hanging out in chat is the best support there is.',
  '',
  'Tell a friend who likes music to work, read or drift off to.',
  '',
  ...SITE_LINKS,
].join('\n');

/** Ready-to-paste channel panels for the Streams page (title + plain text). */
export const CHANNEL_PANELS: readonly { title: string; text: string }[] = [
  { title: 'About', text: ABOUT_COPY },
  { title: 'Site', text: SITE_COPY },
  { title: 'Music', text: MUSIC_COPY },
  { title: 'Credits', text: CREDITS_COPY },
  { title: 'Support', text: SUPPORT_COPY },
];

/** Full Docs/twitch/panels.md body (Twitch's 1000-character panel limit is checked by stream-commands). */
export function panelsMarkdown(panelMax: number): string {
  return `# Twitch panels: ozofm

The text for each panel's description. The 320×100 header images come from the ozofm brand kit. Paste each block into Twitch: Channel, About, Edit panels. Twitch allows up to ${panelMax} characters a panel.

## About

### About

${ABOUT_COPY}

## Music

### Music

${MUSIC_COPY}

## Credits

### Credits

${CREDITS_COPY}

## Support

### Support

${SUPPORT_COPY}

## Commands

See \`commands-panel.md\` (made from the station's command registry; re-make it with \`bun tools/stream-commands.ts\` in ozo).
`;
}
