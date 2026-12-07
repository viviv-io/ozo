// Page cheat sheets: a short overview and a few plain tips per major page, written by hand from each module's own
// README and code (no model). Shortcuts come from the registry at render time, so they never drift from the keys.
export interface PageSheet { title: string; overview: string; tips: readonly string[] }

export const PAGE_SHEETS: Readonly<Record<string, PageSheet>> = {
  '/instruments': {
    title: 'Instruments',
    overview: 'Every ozo synth in one gallery. Play a phrase on a card, pick a preset, then open one to play it with the computer keys, the on-screen piano or MIDI.',
    tips: [
      'Right-click any knob: reset it, copy or paste its value, randomise it inside its range, lock it, learn a MIDI CC, or ask what it does.',
      'Right-click an engine card to preview it, open it, or open its cheat sheet.',
      'Z and X move the octave of the computer keys; A to \' play an octave and a half.',
      'Layer a second engine in the player and balance the two.',
    ],
  },
  '/pipip': {
    title: 'pipip tracker',
    overview: 'A FastTracker 2 style tracker for chip voices. Rows run top to bottom; each channel has a note, an instrument, a volume and an effect column.',
    tips: [
      'Space turns edit mode on; then the bottom two letter rows enter notes in the base octave and the top rows an octave up.',
      'Effects: 0xy arpeggio, 1xx and 2xx slide up and down, 3xx tone portamento, 4xy vibrato, Axy volume slide, Cxx volume.',
      'More effects: Pxx pulse width, Wxy width sweep, Q0x retrigger, Fxx speed or tempo, Zxx filter cutoff.',
      'A tick is 2.5 / tempo seconds; speed is ticks per row; four rows make a beat.',
      'Return plays the song, Shift+Return loops the pattern, Option+Return plays from the cursor.',
      'The F keys jump the base octave. Some browsers keep F3 and F5 for find and reload: use [ and ] there.',
    ],
  },
  '/generate': {
    title: 'Generate',
    overview: 'Endless music from your own library, credited as it plays. Moods and dials steer the engine; Holo follows its signal.',
    tips: [
      'Stay in key: drums and noise always play; a tonal sound plays when its measured key fits, or is transposed up to five semitones to fit, else it is left out.',
      'A sound with a low-confidence key is left out rather than guessed.',
      'Tension and brightness pick the scale on the root: Phrygian when tense and dark, harmonic minor when tense, melodic minor when bright and relaxed, natural minor otherwise.',
      'Every sound played is logged with its credit; nothing plays that the rights gate refuses.',
      'Our own engines (wawaw, tabat, vovov, pipip) play the bass, pad, lead, vocal chops and chip parts.',
    ],
  },
  '/create': {
    title: 'Create',
    overview: 'A song maker for people who never learned a DAW: spark an idea, shape five plain parts, arrange, print.',
    tips: ['Spark gives new ideas for every unlocked part; lock a part to keep it.', 'Type a word to set the mood from it.', '? opens the keys panel here; Space plays or stops.'],
  },
  '/keys': {
    title: 'Keys',
    overview: 'A piano for your MIDI controllers: it names the chord and key as you play, lights the scale and suggests a progression.',
    tips: ['Any ozo engine can be the sound: pick it in Sound.', 'Z and X move the computer keys by an octave.'],
  },
  '/holo': {
    title: 'Holo',
    overview: 'The living background and its library of credited visualisers.',
    tips: ['In the player, H hides the controls and the arrows move between looks.', 'Holo follows ozo’s audio, or Live’s level and beat while Live link plays.'],
  },
  '/mixer': {
    title: 'Mixer',
    overview: 'A song’s stems with faders, mute and solo, plus the bus Console and Routing tabs.',
    tips: ['Open the performance HUD to watch the bus loudness and the audio load while you mix.'],
  },
  '/daw': {
    title: 'senes',
    overview: 'One song as a Session grid (launch clips and scenes on the bar) and an Arrangement timeline, split or in two windows. The keys follow Live where that helps; rebind any of them in Keyboard shortcuts.',
    tips: [
      'Space plays from the playhead (Arrangement) or the top (Session). Tab switches the view; in a split it moves to the other pane.',
      'Select a clip, then: ⌘D duplicates, ⌘E splits at the playhead, ⌘J joins it with the clips it touches, 0 turns it off, ⌘L loops round it, ⌘R or F2 renames it, ⌘U snaps its notes to sixteenths.',
      'In the Session, 0 stops the selected track; arrows walk the grid, Enter launches, Shift+Enter launches the scene.',
      'F9 records your launches into the Arrangement. Q and W zoom out and in. B is draw mode in the clip view.',
      'Where the browser keeps a chord for itself (⌘D, ⌘L, ⌘R), the second chord always works: ⇧⌘D, ⇧⌘L, F2.',
    ],
  },
};
