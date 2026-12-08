// Every chat command in one place: the controller reads it (who may use what, limits, cooldowns), and the cheat sheets
// are generated from it (the dashboard's "Your commands" card, the private stream-commands Parcel and the Twitch
// Commands panel), so code and docs can't drift. A test fails when a handler has no entry here, or an entry no handler.
// Node-free: the dashboard imports it too. Nothing here is personal: no names, paths or machines.

export type Who = 'viewer' | 'owner';
export type Group = 'Music' | 'Visuals' | 'Station' | 'Viewers' | 'Polls';
export interface CommandDef {
  name: string;
  args: string;
  who: Who;
  group: Group;
  /** What it does, in one plain line. */
  does: string;
  example: string;
  /** Seconds before the same command acts again (viewers: for everyone; owner: a typo guard). 0: none. */
  cooldown: number;
  /** Argument limits and other rules, in plain words. */
  limits?: string;
  /** Counts as a flash (a fast full-frame change): held to the flash cap. */
  flash?: boolean;
}

export const OWNER_RATE = { burst: 6, perMinute: 20 } as const;
/** Never more than this many flashes in any one second, whoever asks (photosensitivity). */
export const FLASH_CAP_PER_S = 3;

export const COMMANDS: readonly CommandDef[] = [
  // ---------- owner: music ----------
  { name: 'genre', args: '<name>', who: 'owner', group: 'Music', does: 'Switches the music now, crossfading in on the next bar.', example: '!genre jungle', cooldown: 2, limits: 'a name from !genres; close spellings and aliases work (dnb, ukg, dubstep, chill)' },
  { name: 'genres', args: '', who: 'owner', group: 'Music', does: 'Shows the genre list on stream for a few seconds.', example: '!genres', cooldown: 5 },
  { name: 'drop', args: '', who: 'owner', group: 'Music', does: 'A riser, then the next bar lands as a drop (ends a breakdown).', example: '!drop', cooldown: 4 },
  { name: 'build', args: '', who: 'owner', group: 'Music', does: 'The filter opens and a snare roll builds for 8 bars, then lets go.', example: '!build', cooldown: 4 },
  { name: 'breakdown', args: '', who: 'owner', group: 'Music', does: 'Strips to pads and atmosphere until the next !drop.', example: '!breakdown', cooldown: 4 },
  { name: 'bpm', args: '<n>', who: 'owner', group: 'Music', does: 'Glides the tempo to n over 4 bars.', example: '!bpm 140', cooldown: 4, limits: '60 to 180' },
  { name: 'key', args: '<note> [minor|major]', who: 'owner', group: 'Music', does: 'Moves the music to a new key.', example: '!key f# minor', cooldown: 4, limits: 'a note A to G with # or b; minor if left out' },
  { name: 'slowmo', args: '', who: 'owner', group: 'Music', does: 'Half-time feel for 8 bars.', example: '!slowmo', cooldown: 4 },
  { name: 'double', args: '', who: 'owner', group: 'Music', does: 'Double-time feel for 8 bars.', example: '!double', cooldown: 4 },
  { name: 'rewind', args: '', who: 'owner', group: 'Music', does: 'A tape stop and spin-back (the ozo mark spins), then the last 4 bars again.', example: '!rewind', cooldown: 10 },
  { name: 'skip', args: '', who: 'owner', group: 'Music', does: 'Crossfades to the next track now.', example: '!skip', cooldown: 3 },
  { name: 'chip', args: '', who: 'owner', group: 'Music', does: 'pipip chip mode: a keygen tune plays over the music until !genre.', example: '!chip', cooldown: 4 },
  { name: 'keygen', args: '', who: 'owner', group: 'Music', does: 'pipip chip mode with a random keygen tune and a phosphor "chipped by viviv" intro card.', example: '!keygen', cooldown: 10, flash: true },
  { name: 'vox', args: '[style]', who: 'owner', group: 'Music', does: 'vovov sings a phrase over the music in a style (random if left out).', example: '!vox', cooldown: 8 },
  { name: 'sing', args: '<word>', who: 'owner', group: 'Music', does: 'vovov sings the word over the next phrase.', example: '!sing ozo', cooldown: 8, limits: 'letters only, up to 12' },
  // ---------- owner: visuals ----------
  { name: 'look', args: '<name>', who: 'owner', group: 'Visuals', does: 'Switches the Holo look now (any look on air).', example: '!look tunnel', cooldown: 2 },
  { name: 'theme', args: '<A-F>', who: 'owner', group: 'Visuals', does: 'Switches the overlay theme and keeps it.', example: '!theme D', cooldown: 2, limits: 'A Glass, B Minimal mono, C Tape deck, D Terminal, E Broadcast TV, F Spectrum rail' },
  { name: 'hyperspace', args: '', who: 'owner', group: 'Visuals', does: 'Dozens of cards fan out into hyperspace.', example: '!hyperspace', cooldown: 10 },
  { name: 'freeze', args: '', who: 'owner', group: 'Visuals', does: 'Holds the picture while the music keeps going.', example: '!freeze', cooldown: 2 },
  { name: 'unfreeze', args: '', who: 'owner', group: 'Visuals', does: 'Lets the picture move again.', example: '!unfreeze', cooldown: 0 },
  { name: 'chaos', args: '<seconds>', who: 'owner', group: 'Visuals', does: 'Scrambles the look for a while, then snaps back.', example: '!chaos 10', cooldown: 15, limits: '1 to 30 seconds; at most 3 changes a second', flash: true },
  { name: 'rain', args: '<emoji>', who: 'owner', group: 'Visuals', does: 'Emoji rain for 10 seconds.', example: '!rain 🔥', cooldown: 10, limits: 'only emoji from the list: 🔥 💜 ✨ 🎉 🌊 🌙 ⚡ 🙌 💙 🚀 🎶 🌈 ⭐ 🍄 👾' },
  { name: 'confetti', args: '', who: 'owner', group: 'Visuals', does: 'A spectrum confetti burst.', example: '!confetti', cooldown: 5, flash: true },
  { name: 'spotlight', args: '<name>', who: 'owner', group: 'Visuals', does: 'A friendly shout-out card for someone chatting now.', example: '!spotlight nightowl', cooldown: 20, limits: 'only someone who chatted in the last 10 minutes and has not said !nospotlight; a fixed friendly line, never their messages' },
  { name: 'card', args: '<text> | or <line> | <line> | <BIG LINE>', who: 'owner', group: 'Visuals', does: 'A phosphor terminal card types itself out for about 6 seconds; the last line is the big one.', example: '!card connect', cooldown: 6, limits: 'presets: connect, granted, online, welcome <name> (someone chatting now); or up to 5 lines split by |, 40 characters each, letters, numbers and basic punctuation; no links, @mentions or crack, serial, patch or hack wording', flash: true },
  { name: 'blackout', args: '', who: 'owner', group: 'Visuals', does: 'Fades to black with only the maker credit for a moment.', example: '!blackout', cooldown: 10 },
  // ---------- owner: station ----------
  { name: 'lock', args: '', who: 'owner', group: 'Station', does: 'Stops viewer commands and polls from changing the genre, look or theme.', example: '!lock', cooldown: 0 },
  { name: 'unlock', args: '', who: 'owner', group: 'Station', does: 'Lets viewers steer again.', example: '!unlock', cooldown: 0 },
  { name: 'poll', args: '<a> | <b> [| c | d]', who: 'owner', group: 'Station', does: 'Starts a viewer poll with your own options.', example: '!poll jungle | halftime', cooldown: 10, limits: '2 to 4 options, each up to 24 letters, numbers and spaces' },
  { name: 'queue', args: '<genre>', who: 'owner', group: 'Station', does: 'Sets what plays next and shows it as up next.', example: '!queue calm', cooldown: 3, limits: 'a name from !genres' },
  { name: 'marker', args: '<note>', who: 'owner', group: 'Station', does: 'Drops a marker in the dashboard log, for clips later. Never on stream.', example: '!marker that drop', cooldown: 2, limits: 'up to 60 characters' },
  { name: 'help', args: '', who: 'owner', group: 'Station', does: 'Opens or closes "Your commands" on the dashboard. Never on stream.', example: '!help', cooldown: 0 },
  // ---------- viewers ----------
  { name: 'look', args: '<name>', who: 'viewer', group: 'Viewers', does: 'Asks for a Holo look.', example: '!look tunnel', cooldown: 30, limits: 'looks on air only; in a busy chat it counts toward the next look poll' },
  { name: 'vibe', args: '<calm|steady|drive>', who: 'viewer', group: 'Viewers', does: 'Leans the music calmer or harder.', example: '!vibe drive', cooldown: 20 },
  { name: 'vowel', args: '<a|e|i|o|u>', who: 'viewer', group: 'Viewers', does: 'Colours the sound with a vowel.', example: '!vowel o', cooldown: 5 },
  { name: 'next', args: '', who: 'viewer', group: 'Viewers', does: 'Starts a poll for the next song.', example: '!next', cooldown: 60 },
  { name: 'theme', args: '', who: 'viewer', group: 'Viewers', does: 'Starts a poll for the overlay theme.', example: '!theme', cooldown: 900, limits: 'one theme poll every 15 minutes' },
  { name: 'more', args: '<genre>', who: 'viewer', group: 'Viewers', does: 'Leans the genre blend toward a genre (a vote that fades over a few minutes).', example: '!more jungle', cooldown: 0, limits: 'only genres in the blend, while the blend is on; one vote each, your latest counts' },
  { name: 'station', args: '<name>', who: 'viewer', group: 'Viewers', does: 'Asks for an ozo fm station: the stream crossfades into it on a bar line.', example: '!station garage', cooldown: 60, limits: 'one of the 15 stations in !stations; close spellings and genre words work (garage, dnb, amen, footwork, lofi, techno, metal); in a busy chat it counts toward the next station poll' },
  { name: 'stations', args: '', who: 'viewer', group: 'Viewers', does: 'Shows the station list on stream for a few seconds.', example: '!stations', cooldown: 30 },
  { name: 'looks', args: '', who: 'viewer', group: 'Viewers', does: 'Shows the looks you can ask for on stream for a few seconds.', example: '!looks', cooldown: 30 },
  { name: 'genre', args: '<name>', who: 'viewer', group: 'Viewers', does: 'Leans the genre blend toward a genre, like !more.', example: '!genre jungle', cooldown: 0, limits: 'only genres in the blend, while the blend is on; one vote each, your latest counts' },
  { name: 'commands', args: '', who: 'viewer', group: 'Viewers', does: 'Shows the cheat sheet on stream: stations, looks, vibes and commands.', example: '!commands', cooldown: 60, limits: '!help works too' },
  { name: 'nospotlight', args: '', who: 'viewer', group: 'Viewers', does: 'Keeps your name out of shout-outs.', example: '!nospotlight', cooldown: 0 },
  { name: 'spotlightok', args: '', who: 'viewer', group: 'Viewers', does: 'Allows shout-outs again after !nospotlight.', example: '!spotlightok', cooldown: 0 },
  // ---------- polls ----------
  { name: 'vote', args: '<1|2|3|4>', who: 'viewer', group: 'Polls', does: 'Votes in the poll on screen. One vote each; a new vote changes yours.', example: '!vote 2', cooldown: 0, limits: 'polls run 60 to 90 seconds; the winner lands at the end of a phrase or track' },
];

export const ownerCommands = () => COMMANDS.filter((c) => c.who === 'owner');
export const viewerCommands = () => COMMANDS.filter((c) => c.who === 'viewer');
export const def = (name: string, who: Who) => COMMANDS.find((c) => c.name === name && c.who === who) ?? null;
export const usage = (c: CommandDef) => `!${c.name}${c.args ? ' ' + c.args : ''}`;

export const OWNER_CHECK = [
  'Twitch: the message tags must say broadcaster (the broadcaster badge, or the sender id equals the channel id). A display name alone never counts.',
  'YouTube: the live chat API must mark the author as the chat owner (isChatOwner).',
  'Moderators get owner commands only when station.json says "chat": { "ownerMods": true } (off by default).',
  'The dashboard test chat can act as owner, for local tests only.',
];
