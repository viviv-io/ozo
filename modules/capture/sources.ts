// Every ozo tool that makes sound or pictures, and how it gets the look-back buffer. coverage.test.ts reads this
// list, every route in src/routes.tsx and every demo page, and fails when a tool that sounds has no capture.
//
//   mounted  the file mounts capture (useCapture + CaptureBar, CaptureMount, BusCapture or a video bar)
//   via      plays through another tool's sound (say which); capture it there
//   handed   another agent owns the file; the mount was handed over (a one-line CaptureMount or VideoCaptureBar)
//   planned  not built yet; mounts capture when it is
//   silent   makes no sound and no pictures of its own
export type CaptureStatus = 'mounted' | 'via' | 'handed' | 'planned' | 'silent';

export interface CaptureEntry {
  id: string;
  name: string;
  kind: 'audio' | 'video' | 'none';
  status: CaptureStatus;
  /** Where the mount lives (paths from ozo). */
  files?: string[];
  note?: string;
}

export const CAPTURE_SOURCES: readonly CaptureEntry[] = [
  { id: 'instruments', name: 'Instruments player', kind: 'audio', status: 'mounted', files: ['modules/instruments/InstrumentsPage.tsx'] },
  { id: 'demo:*', name: 'Every engine demo page', kind: 'audio', status: 'mounted', files: ['modules/synths/SynthDemo.tsx', 'modules/vox/VoxDemo.tsx', 'modules/synths/sub37/Panel.tsx', 'modules/synths/drums/DrumsDemo.tsx', 'modules/synths/chip/ChipDemo.tsx'], note: 'checked per demo by coverage.test.ts' },
  { id: 'generate', name: 'Generate', kind: 'audio', status: 'mounted', files: ['modules/generate/GenerateView.tsx'] },
  { id: 'create', name: 'Create', kind: 'audio', status: 'mounted', files: ['modules/create/CreatePage.tsx', 'modules/create/demo.tsx'] },
  { id: 'keys', name: 'Keys', kind: 'audio', status: 'mounted', files: ['modules/keys/KeysView.tsx'] },
  { id: 'kepek', name: 'welew gravity-well sequencer', kind: 'audio', status: 'mounted', files: ['modules/kepek/KepekPage.tsx'] },
  { id: 'pipip', name: 'pipip tracker', kind: 'audio', status: 'mounted', files: ['modules/pipip/TrackerPage.tsx'] },
  { id: 'tumut', name: 'tumut drum machine', kind: 'audio', status: 'mounted', files: ['modules/tumut/TumutPage.tsx'] },
  { id: 'nature', name: 'murum nature bed', kind: 'audio', status: 'mounted', files: ['modules/nature/NaturePage.tsx'] },
  { id: 'mixer', name: 'Mixer and the bus (any channel or bus, master included)', kind: 'audio', status: 'mounted', files: ['src/pages/Mixer.tsx'] },
  { id: 'player', name: 'The shared player', kind: 'audio', status: 'mounted', files: ['src/pages/Library.tsx'] },
  { id: 'fx', name: 'FX rack (kerek) and nobon demo', kind: 'audio', status: 'mounted', files: ['modules/fx/FxDemo.tsx'] },
  { id: 'eq', name: 'beleb EQ (page and demo)', kind: 'audio', status: 'mounted', files: ['modules/eq/BelebPage.tsx'] },
  { id: 'mess', name: 'punup demo (bus master, punup on it)', kind: 'audio', status: 'mounted', files: ['modules/mess/PunupDemo.tsx'] },
  { id: 'holo', name: 'Holo', kind: 'video', status: 'mounted', files: ['src/pages/holo/Player.tsx'] },
  { id: 'broadcast', name: 'Broadcast station', kind: 'video', status: 'handed', files: ['src/pages/broadcast/Broadcast.tsx'], note: 'the broadcast agent owns it; hook handed over 6 Dec' },
  { id: 'ozo-fm', name: 'ozo fm demo (static, download only)', kind: 'audio', status: 'handed', files: ['modules/ozo-fm/main.tsx'], note: 'the fm agent owns it (adding Keep this); CaptureMount staticSite' },
  { id: 'playground', name: 'Playground (any cable or module output)', kind: 'audio', status: 'planned' },
  { id: 'splash', name: 'Splash site music (static, download only)', kind: 'audio', status: 'planned', note: 'not in this tree; CaptureMount staticSite' },
  { id: 'retro', name: 'Retro pack (looks, yesey, sounds)', kind: 'audio', status: 'mounted', files: ['modules/retro/RetroPage.tsx'] },
  { id: 'folof', name: 'folof shaders', kind: 'video', status: 'planned', note: 'a canvas; mounts useVideoCapture + VideoCaptureBar on .folof-canvas next' },
  { id: 'ozomatic', name: 'Ozomatic mixer', kind: 'video', status: 'planned', note: 'stage canvas + folof layer; mounts useVideoCapture + VideoCaptureBar next' },
  { id: 'streamer-kit', name: 'Streamer kit capture tool', kind: 'video', status: 'planned' },
  // Routes that play through the shared player (capture it from the Library page) or make no sound.
  { id: 'route:/review', name: 'Review', kind: 'audio', status: 'via', note: 'player' },
  { id: 'route:/meld', name: 'Smear and meld', kind: 'audio', status: 'via', note: 'player' },
  { id: 'route:/songs', name: 'Song flow', kind: 'audio', status: 'via', note: 'player' },
  { id: 'route:/credits', name: 'Credits', kind: 'audio', status: 'via', note: 'player' },
  { id: 'route:/tags', name: 'Tags', kind: 'audio', status: 'via', note: 'player' },
  { id: 'route:/daw', name: 'senes (Session and Arrangement)', kind: 'audio', status: 'via', note: 'plays the Instruments engines: capture them on the bus from the Mixer (bus flag on); a CaptureBar of its own is a follow-up' },
  { id: 'route:/market', name: 'sukus marketplace', kind: 'none', status: 'silent', note: 'a catalogue; the pops it opens mount their own capture' },
  ...['/command', '/runs', '/agent', '/hardware', '/projects', '/tidy', '/docs', '/progress', '/setup', '/preferences'].map((p): CaptureEntry => ({ id: `route:${p}`, name: p, kind: 'none', status: 'silent' })),
];

/** Which registry entry covers a route path. */
export const ROUTE_TOOL: Readonly<Record<string, string>> = {
  '/instruments': 'instruments', '/generate': 'generate', '/create': 'create', '/keys': 'keys', '/pipip': 'pipip', '/tumut': 'tumut', '/murum': 'nature', '/kepek': 'kepek',
  '/mixer': 'mixer', '/library': 'player', '/holo': 'holo', '/broadcast': 'broadcast',
  '/eq': 'eq', '/fx': 'fx', '/folof': 'folof', '/ozomatic': 'ozomatic', '/retro': 'retro',
};
