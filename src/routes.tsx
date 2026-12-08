// Every tool demo has its own route and page, so each can be shown alone. The rail and the Tools index read this list.
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import { routeIndex } from './routeIndex';
import './flavour';

export interface RouteDef { path: string; title: string; glyph: string; line: string; group: 'Start' | 'Find' | 'Bring back' | 'Make' | 'House' | 'Dev'; soon?: string; page: LazyExoticComponent<ComponentType> }
const p = (f: () => Promise<{ default: ComponentType }>) => lazy(f);

const ALL_ROUTES: RouteDef[] = [
  { path: '/command', title: 'Command Center', glyph: 'command', group: 'Start', line: 'Every command by what you’re doing, copy or run, and what needs you now: watcher, collect, demos, waiting sounds, services.', page: p(() => import('./pages/command/Root')) },
  { path: '/library', title: 'Library', glyph: 'library', group: 'Find', line: 'Every sound you have, in one list: pools, picks, long form and your folders. Many views.', page: p(() => import('./pages/Library')) },
  { path: '/review', title: 'Review', glyph: 'review', group: 'Find', line: 'Keep, discard or lengthen resampled sounds, with the local model’s suggestions.', page: p(() => import('./pages/Review')) },
  { path: '/credits', title: 'Credits and rights', glyph: 'credit', group: 'Find', line: 'Who made each sound and what you may do with it: yours, licensed, shareable, unknown.', page: p(() => import('./pages/Credits')) },
  { path: '/tags', title: 'Tags and taste', glyph: 'tag', group: 'Find', line: 'The tag vocabulary with colours and glyphs, bans and merges, and what you keep.', page: p(() => import('./pages/Tags')) },
  { path: '/meld', title: 'Smear and meld', glyph: 'meld', group: 'Bring back', line: 'Stretch, blur and grain one sound, or blend two to four. Preview, then render.', page: p(() => import('./pages/Meld')) },
{ path: '/runs', title: 'Tools', glyph: 'tools', group: 'Bring back', line: 'The project’s own tools (resample lab, hardware takes, pools, catalogues, batch jobs) with live steps.', page: p(() => import('./pages/Runs')) },
  // The local agent needs a model, so the no-agent build leaves it out (and its page is not in that bundle).
  ...(__OZO_AI__ ? [{ path: '/agent', title: 'Local agent', glyph: 'agent', group: 'Bring back', line: 'Ask a local model, run the agent with live steps, hand off when it can’t finish.', page: p(() => import('./pages/Agent')) }] as RouteDef[] : []),
  { path: '/hardware', title: 'Hardware packs', glyph: 'hardware', group: 'Bring back', soon: 'coming', line: 'Long takes from your synths, cut into packs. Coming.', page: p(() => import('./pages/Soon')) },
  { path: '/songs', title: 'Song flow', glyph: 'song', group: 'Make', line: 'Start a song, pick sounds with credits, build, remix, recompile, mesh, split.', page: p(() => import('./pages/Songs')) },
  { path: '/mixer', title: 'Mixer', glyph: 'mixer', group: 'Make', line: 'A song’s stems with faders, mute and solo, in the browser.', page: p(() => import('./pages/Mixer')) },
  { path: '/daw', title: 'senes', glyph: 'song', group: 'Make', line: 'A focused clip-launch view: one song as a Session grid (launch clips and scenes on the bar) and an Arrangement timeline (loop brace, zoom), recording launches into it. Esc leaves.', page: p(() => import('../modules/daw/DawPage')) },
  { path: '/eq', title: 'beleb EQ', glyph: 'mixer', group: 'Make', line: 'A 16-band dynamic EQ: bands that move with their own level or another track’s, mid/side, linear phase.', page: p(() => import('../modules/eq/BelebPage')) },
  { path: '/create', title: 'Create', glyph: 'create', group: 'Make', line: 'A whole new way of creating music: a song maker for people who never learned a DAW. Spark, shape five plain parts, arrange, print.', page: p(() => import('../modules/create/CreatePage')) },
  { path: '/generate', title: 'Generate', glyph: 'generate', group: 'Make', line: 'Endless music from your library, credited as it plays: From Mars drums on Sterope\'s clock, Holo on its signal.', page: p(() => import('../modules/generate/GeneratePage')) },
  { path: '/instruments', title: 'Instruments', glyph: 'instruments', group: 'Make', line: 'Every synth in ozo in one gallery: hear a phrase, pick a preset, then play one (or two layered) with the keys, your computer keyboard or MIDI.', page: p(() => import('../modules/instruments/InstrumentsPage')) },
  { path: '/kepek', title: 'welew', glyph: 'generate', group: 'Make', line: 'The gravity-well sequencer: drop engines into a funnel as coins; each orbit falls, speeds up and fires notes on the gates it crosses. Odd meters, polyrhythm, rolls, wormholes between wells, song chains and a motion lane for the visuals.', page: p(() => import('../modules/kepek/KepekPage')) },
  { path: '/pipip', title: 'pipip', glyph: 'engine:pipip', group: 'Make', line: 'The chiptune tracker: write songs for NES-, Game Boy-, C64- and Amiga-style chips in a pattern grid, a song map or an arrangement, with FT2 keys, MIDI, instruments with macros, and export of stems and MIDI into staging.', page: p(() => import('../modules/pipip/TrackerPage')) },
  { path: '/murum', title: 'murum', glyph: 'engine:murum', group: 'Make', line: 'Outdoor beds that never loop: water, birds, insects, fire, wind and thunder, all synthesised, on an XY pad (time of day, closeness) with weather, warmth, scenes, a seed and event pads.', page: p(() => import('../modules/nature/NaturePage')) },
  { path: '/tumut', title: 'tumut', glyph: 'engine:tumut', group: 'Make', line: 'The drum machine: thirteen synthesized voices and your kits, in four views (Lane Bench, Stage, Hit Anatomy, Pattern Text) over one kit and pattern, played from pads, keys and MIDI.', page: p(() => import('../modules/tumut/TumutPage')) },
  { path: '/keys', title: 'Keys', glyph: 'keys', group: 'Make', line: 'A piano with your MIDI controllers: the chord and key named as you play, the scale lit, a progression to try.', page: p(() => import('../modules/keys/KeysPage')) },
  { path: '/folof', title: 'folof shaders', glyph: 'holo', group: 'Make', line: 'Shaders that flow: a noise library, feeds patched into shaders (images, video, camera, screen, other shaders) and audio-reactive looks. Experimental.', page: p(() => import('../modules/folof/FolofPage')) },
  { path: '/ozomatic', title: 'Ozomatic', glyph: 'holo', group: 'Make', line: 'Mix Holo looks, folof presets and Unsplash stills with motion hosts, mirror, kaleidoscope and repeating tile. Photographer credits stay on screen.', page: p(() => import('../modules/ozomatic/OzomaticPage')) },
  { path: '/retro', title: 'Retro pack', glyph: 'holo', group: 'Make', line: 'Old-time newsreels, CRT tubes, worn VHS and lofi late nights: one-click presets that set the look, the yesey filter chain and the sounds together.', page: p(() => import('../modules/retro/RetroPage')) },
  { path: '/market', title: 'sukus marketplace', glyph: 'grid', group: 'Make', line: 'Every engine, effect and pop in ozo as a plugin: search, filter by kind, family and tag, and see each one\'s params, presets, ports and credits. Open any as a pop.', page: p(() => import('../modules/market/MarketPage')) },
  { path: '/holo', title: 'Holo', glyph: 'holo', group: 'Make', line: 'The living background and its library of credited visualisers: live thumbnails, favourites, a playlist player, and any look behind ozo.', page: p(() => import('./pages/Holo')) },
  { path: '/projects', title: 'Projects', glyph: 'projects', group: 'House', line: 'Songs, sets and lessons with status; start something; ideas.', page: p(() => import('./pages/Projects')) },
  { path: '/tidy', title: 'Tidy', glyph: 'tidy', group: 'House', line: 'Disk space, duplicates, stale items and file-index proposals. Reports only.', page: p(() => import('./pages/Tidy')) },
  { path: '/docs', title: 'Docs', glyph: 'docs', group: 'House', line: 'The project’s docs, agent guides and merge history.', page: p(() => import('./pages/Docs')) },
  // Progress is for whoever builds ozo: on the dev server only, so no built flavour carries the page.
  ...(__OZO_DEV__ ? [{ path: '/progress', title: 'Progress', glyph: 'bolt', group: 'Dev', line: 'What is in progress now: agents at work, the latest merges, the checklist, engines and songs.', page: p(() => import('./pages/Progress')) }] as RouteDef[] : []),
  // Broadcast (the station): the dev server and the station build only, so no public flavour carries it.
  ...(__OZO_DEV__ || __OZO_STATION__ ? [{ path: '/broadcast', title: 'Broadcast', glyph: 'holo', group: 'Dev', line: 'The 24/7 station: Holo full screen with your own music, captured and sent to ffmpeg (a test sink, a file, YouTube).', page: p(() => import('./pages/broadcast/Broadcast')) }] as RouteDef[] : []),
  { path: '/preferences', title: 'Preferences', glyph: 'setup', group: 'House', line: 'Look and feel (panel opacity, corners, theme, comfort), then Audio and MIDI. ⌘, in the ozo app.', page: p(() => import('./preferences/Preferences')) },
  { path: '/setup', title: 'Setup', glyph: 'setup', group: 'House', line: 'Where your project, folders, Python and Ollama are.', page: p(() => import('./pages/Setup')) },
];

// The shared studio build (OZO_FLAVOUR=studio, modules/ozo-studio) keeps only the pages that run in the browser alone.
// Its Vite config swaps every other page's module for a "not in the shared build" note, so their code never ships;
// reaching one of their addresses shows that note (StudioHome) instead of a broken page.
export const SHARED_PATHS: readonly string[] = ['/instruments', '/kepek', '/eq', '/folof', '/holo', '/keys', '/pipip', '/tumut'];
const FX_ROUTE: RouteDef = { path: '/fx', title: 'kerek FX and nobon', glyph: 'tools', group: 'Make', line: 'The FX rack with nobon\'s one-knob stage, and the tape looper and stretcher, played by tikit\'s arp.', page: p(() => import('../modules/ozo-studio/FxPage')) };
/** The deserted-island build (__OZO_ISLAND__, inside the native app, no network) keeps these too: they need no server
 *  (senes plays Instruments engines on tikit's clock; the retro pack is presets and synthesised sounds). */
export const ISLAND_PATHS: readonly string[] = ['/daw', '/retro'];
const KEPT: readonly string[] = __OZO_ISLAND__ ? [...SHARED_PATHS, ...ISLAND_PATHS] : SHARED_PATHS;
export const ROUTES: RouteDef[] = __OZO_SHARED__ ? [...ALL_ROUTES.filter((r) => KEPT.includes(r.path)), FX_ROUTE] : ALL_ROUTES;
/** Pages left out of the shared build, by address and title (empty in every other build). */
export const NOT_SHARED: readonly { path: string; title: string }[] = __OZO_SHARED__ ? ALL_ROUTES.filter((r) => !KEPT.includes(r.path)).map((r) => ({ path: r.path, title: r.title })) : [];
export const HOME = __OZO_SHARED__ ? p(() => import('../modules/ozo-studio/StudioHome')) : p(() => import('./pages/Home'));

routeIndex.list = ROUTES;
