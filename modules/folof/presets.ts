// folof's audio-reactive presets. Each is a small graph that learns from a shader ozo already has (see the Parcel
// shader-notes) and maps its params onto the analysis feed. Every one has a strength control (Player.strength) and
// keeps to the flash rule (hit signals are guarded in signals.ts).
import './sacred';
import './retro';
import './voxel';
import { makeNode, type Graph, type GraphNode } from './graph';
import { Director } from './director';
import type { SignalMap } from './signals';

export interface Preset {
  id: string;
  name: string;
  line: string;
  /** The ozo shader it learns from. */
  from: string;
  /** He said he loves the look it learns from (taste.csv). */
  loved?: boolean;
  /** Behind the Experimental switch (camera feeds, wilder looks). */
  experimental?: boolean;
  strength: number;
  graph: Graph;
  /** A terminal director types commands that steer it (director.ts); the number is its seed. */
  director?: number;
}

const n = (kind: string, id: string, params: Record<string, number> = {}, maps: SignalMap[] = [], extra: Partial<GraphNode> = {}) => makeNode(kind, id, params, { maps, ...extra });
const out = (from: string, params: Record<string, number> = {}): { node: GraphNode; edge: { from: string; to: string; port: number } } => ({ node: n('output', 'out', params), edge: { from, to: 'out', port: 0 } });
function chain(nodes: GraphNode[], edges: [string, string, number?][], outParams: Record<string, number> = {}): Graph {
  const last = edges.length ? edges[edges.length - 1]![1] : nodes[nodes.length - 1]!.id;
  const o = out(last, outParams);
  return { v: 1, nodes: [...nodes, o.node], edges: [...edges.map(([from, to, port]) => ({ from, to, port: port ?? 0 })), o.edge], out: 'out' };
}
const solo = (node: GraphNode, outParams: Record<string, number> = {}): Graph => { const o = out(node.id, outParams); return { v: 1, nodes: [node, o.node], edges: [o.edge], out: 'out' }; };

export const PRESETS: Preset[] = [
  {
    id: 'prism-breathe', name: 'Prism breathe', strength: 0.7, loved: true,
    from: 'The ozo stream view background (prism light leak, theme D scanlines)',
    line: 'The diagonal rainbow beam breathes wider with the low end, its colours slide with the highs, the scanlines step with the beat.',
    graph: chain([
      n('prism', 'beam', {}, [{ param: 'width', source: 'low', amount: 0.25, smooth: 0.12, curve: 'ease' }, { param: 'hue', source: 'high', amount: 0.2, smooth: 0.3 }, { param: 'glow', source: 'rms', amount: 0.2, smooth: 0.15 }]),
      n('blur', 'soft', { radius: 10, glow: 0.5 }),
    ], [['beam', 'soft']], { vignette: 0.5 }),
  },
  {
    id: 'prism-drift', name: 'Prism drift', strength: 0.6, loved: true,
    from: 'The stream view prism leak, with Holo\'s feedback trails',
    line: 'The beam drifts across with the low end and leaves soft trails; the highs turn the spectrum; scanlines ride the beat.',
    graph: chain([
      n('prism', 'beam', { drift: 0.8, scan: 0 }, [{ param: 'offset', source: 'low', amount: 0.18, smooth: 0.4, curve: 'ease' }, { param: 'hue', source: 'high', amount: 0.25, smooth: 0.25 }]),
      n('feedback', 'trail', { decay: 0.93, zoom: 0.002, turn: 0, flow: 0.003, mix: 0.6 }),
      n('scan', 'lines', { period: 4, depth: 0.14, roll: 1 }),
    ], [['beam', 'trail'], ['trail', 'lines']]),
  },
  {
    id: 'foil-highs', name: 'Foil smear on highs', strength: 0.7, loved: true,
    from: 'Holo foil-smear (the ozo fm stage look he loves)',
    line: 'Thin-film streaks slide along the light; the highs make them shimmer, the level smears them further.',
    graph: solo(n('foil', 'foil', {}, [{ param: 'shimmer', source: 'high', amount: 0.35, smooth: 0.1 }, { param: 'smear', source: 'rms', amount: 0.25, smooth: 0.2 }])),
  },
  {
    id: 'iris-kicks', name: 'Iris ripple on kicks', strength: 0.7,
    from: 'iris feedback warp (iris-lab, Holo\'s parent)',
    line: 'The spectrum ring glows round a spinning field; each kick sends a ripple outward and pulls the field in.',
    graph: solo(n('iris', 'iris', {}, [{ param: 'swirl', source: 'mid', amount: 0.2, smooth: 0.3 }, { param: 'zoom', source: 'kick', amount: 0.3, smooth: 0.05 }])),
  },
  {
    id: 'vapor-onsets', name: 'Vapor letters on onsets', strength: 0.7, loved: true,
    from: 'The viviv.io vapor heading',
    line: 'The word ozo breaks into vapour on each onset and reforms between them, over a dim nebula.',
    graph: {
      v: 1,
      nodes: [
        n('text', 'word', {}, [], { text: 'ozo' }),
        n('vapor', 'vapor', {}, [{ param: 'rise', source: 'rms', amount: 0.2, smooth: 0.2 }]),
        n('nebula', 'sky', { glow: 0.5, dark: 0.8 }),
        n('blend', 'mix', { mode: 2, amount: 1 }),
        n('output', 'out'),
      ],
      edges: [{ from: 'word', to: 'vapor', port: 0 }, { from: 'sky', to: 'mix', port: 0 }, { from: 'vapor', to: 'mix', port: 1 }, { from: 'mix', to: 'out', port: 0 }],
      out: 'out',
    },
  },
  {
    id: 'nebula-low', name: 'Nebula on the low end', strength: 0.7,
    from: 'The timeline\'s nebula backdrop and Shader Lab\'s Warp',
    line: 'A domain-warped nebula; the low end folds the warp deeper, brightness follows the sound\'s colour.',
    graph: solo(n('nebula', 'neb', {}, [{ param: 'warp', source: 'low', amount: 0.3, smooth: 0.25, curve: 'ease' }, { param: 'hue', source: 'centroid', amount: 0.15, smooth: 1 }])),
  },
  {
    id: 'star-drift', name: 'Star drift', strength: 0.5, loved: true,
    from: 'The starfield app\'s background (slow star drift behind glass)',
    line: 'Three layers of stars drift with the music\'s level, twinkle with the highs, and the low end pulls a faint wormhole.',
    graph: solo(n('stars', 'stars', {}, [{ param: 'speed', source: 'rms', amount: 0.15, smooth: 1 }, { param: 'pull', source: 'kick', amount: 0.3, smooth: 0.15 }])),
  },
  {
    id: 'starfield-classic', name: 'Starfield classic', strength: 0.6, loved: true,
    from: 'The starfield app\'s classic sky, from its portable module (star drift and gravity-iris wormholes)',
    line: 'The starfield sky itself: the stars drift with the tempo, the wormholes ripple on kicks and the low end stirs the drift.',
    graph: solo(n('classic', 'sky', { speed: 0.5, tempo: 1 }, [{ param: 'ripple', source: 'kick', amount: 0.5, smooth: 0.15 }, { param: 'movement', source: 'low', amount: 0.2, smooth: 0.6 }])),
  },
  {
    id: 'cell-foam', name: 'Cell foam on mids', strength: 0.6,
    from: 'Shader Lab\'s Mica (thin film flakes) with Worley cells',
    line: 'Glowing foam cells in thin-film colour; the mids swell them, the highs tighten the edges.',
    graph: solo(n('cells', 'cells', {}, [{ param: 'edge', source: 'high', amount: -0.15, smooth: 0.1 }])),
  },
  {
    id: 'curl-smoke', name: 'Curl smoke', strength: 0.7,
    from: 'iris\'s noise-flow field and Shader Lab\'s Eddies',
    line: 'Smoke carried by curl noise; the level puffs more in and speeds the flow.',
    graph: solo(n('smoke', 'smoke', {}, [{ param: 'puff', source: 'rms', amount: 0.5, smooth: 0.1 }, { param: 'flow', source: 'low', amount: 0.2, smooth: 0.3 }])),
  },
  {
    id: 'ridge-lightning', name: 'Ridge lightning', strength: 0.5,
    from: 'Holo\'s hit tears, made calm: ridged noise instead of static',
    line: 'Ridged crests like slow lightning; kicks brighten them, never more than three times a second.',
    graph: chain([n('ridges', 'ridges', {}, [{ param: 'sharp', source: 'kick', amount: -0.2, smooth: 0.08 }]), n('scan', 'lines', { depth: 0.08 })], [['ridges', 'lines']]),
  },
  {
    id: 'spectrum-glass', name: 'Spectrum glass', strength: 0.8,
    from: 'Holo\'s data grid and the output scope\'s waterfall (he loves the scope)',
    line: 'The spectrum scrolls up as a waterfall on Holo\'s glass grid.',
    graph: solo(n('waterfall', 'fall')),
  },
  {
    id: 'mandala-nebula', name: 'Mandala nebula', strength: 0.6,
    from: 'Shader Lab\'s Kaleido and iris\'s mirror style',
    line: 'The nebula folded into a six-fold mandala with trails; the beat turns it, the low end grows it.',
    graph: chain([
      n('nebula', 'neb', { scale: 0.8 }, [{ param: 'warp', source: 'low', amount: 0.25, smooth: 0.3 }]),
      n('kaleido', 'fold', { n: 6, spin: 0.03 }, [{ param: 'zoom', source: 'low', amount: 0.08, smooth: 0.3 }]),
      n('feedback', 'trail', { decay: 0.9, zoom: 0.004, turn: 0.003, mix: 0.5 }),
    ], [['neb', 'fold'], ['fold', 'trail']]),
  },
  {
    id: 'note-bloom', name: 'Note bloom', strength: 0.7,
    from: 'iris\'s ring, driven by the sequencer instead of the analysis',
    line: 'Each note from the sequencer lanes blooms the ring; its pitch sets the ring size, the motion lane sets the swirl.',
    graph: solo(n('iris', 'iris', { decay: 0.93 }, [{ param: 'ring', source: 'pitch', amount: 0.6, smooth: 0.08 }, { param: 'zoom', source: 'note', amount: 0.4, smooth: 0.03 }, { param: 'swirl', source: 'motion', amount: 0.5, smooth: 0.2 }])),
  },
  {
    id: 'camera-dream', name: 'Camera dream', strength: 0.6, experimental: true,
    from: 'Shader Lab\'s Displace meld and Holo\'s feedback',
    line: 'Your camera (only after you press Start camera), bent by moving noise and smeared into trails; the low end bends harder. Nothing leaves this device.',
    graph: {
      v: 1,
      nodes: [
        n('camera', 'cam'),
        n('noise', 'map', { type: 8, scale: 1.5, speed: 0.15, colour: 0 }),
        n('displace', 'bend', { amount: 0.04 }, [{ param: 'amount', source: 'low', amount: 0.25, smooth: 0.2 }]),
        n('feedback', 'trail', { decay: 0.9, zoom: 0.003, mix: 0.5, hue: 0.01 }),
        n('grade', 'tone', { palette: 2, contrast: 1.2 }),
        n('output', 'out'),
      ],
      edges: [{ from: 'cam', to: 'bend', port: 0 }, { from: 'map', to: 'bend', port: 1 }, { from: 'bend', to: 'trail', port: 0 }, { from: 'trail', to: 'tone', port: 0 }, { from: 'tone', to: 'out', port: 0 }],
      out: 'out',
    },
  },
  // ---- sacred geometry (sacred.ts): scenes in the spirit of psychedelic generative music videos, original maths ----
  {
    id: 'sacred-flower-bloom', name: 'Flower of Life bloom', strength: 0.7,
    from: 'Sacred geometry: the Flower of Life, with Holo\'s thin-film colour',
    line: 'The Flower of Life draws itself in ring by ring and back out; kicks pulse it, the highs shimmer the lines, the motion lane morphs it into the Seed of Life.',
    graph: chain([
      n('flower', 'flower', { cycle: 16, scale: 1.4, film: 0.8, glow: 0.9 }, [{ param: 'morph', source: 'motion', amount: 0.6, smooth: 0.6, curve: 'ease' }, { param: 'hue', source: 'high', amount: 0.15, smooth: 0.3 }]),
      n('feedback', 'trail', { decay: 0.9, zoom: 0.002, turn: 0.001, mix: 0.7 }),
    ], [['flower', 'trail']], { vignette: 0.5 }),
  },
  {
    id: 'sacred-metatron-kicks', name: 'Metatron on kicks', strength: 0.7,
    from: 'Sacred geometry: Metatron\'s Cube',
    line: 'Metatron\'s Cube with its 78 lines; the kick pulses its size, the low end ripples space, sections nest the Flower inside.',
    graph: solo(n('metatron', 'cube', { form2: 1, spin: 0.05, glow: 1 }, [{ param: 'nest', source: 'section', amount: 0.6, smooth: 1.5, curve: 'step', lo: 0, hi: 1 }, { param: 'fold', source: 'low', amount: 0.3, smooth: 0.2 }])),
  },
  {
    id: 'sacred-sri-yantra', name: 'Sri Yantra trails', strength: 0.6,
    from: 'Sacred geometry: the Sri Yantra, with iris\'s feedback',
    line: 'The nine triangles draw in slowly and leave turning trails; the mids widen the glow.',
    graph: chain([
      n('sriyantra', 'yantra', { cycle: 24, spin: 0.02, film: 0.4, hue: 0.1 }, [{ param: 'glow', source: 'mid', amount: 0.25, smooth: 0.3 }]),
      n('feedback', 'trail', { decay: 0.92, zoom: 0.004, turn: 0.002, mix: 0.6, hue: 0.004 }),
    ], [['yantra', 'trail']]),
  },
  {
    id: 'sacred-seed-mandala', name: 'Seed mandala', strength: 0.7,
    from: 'Sacred geometry: the Seed of Life folded by Shader Lab\'s kaleidoscope',
    line: 'The Seed of Life folded twelve ways into a turning mandala; the low end grows it, notes from the sequencer bloom it.',
    graph: chain([
      n('seed', 'seed', { scale: 0.7, glow: 1.2 }, [{ param: 'scale', source: 'low', amount: 0.12, smooth: 0.2 }, { param: 'glow', source: 'note', amount: 0.25, smooth: 0.05 }]),
      n('kaleido', 'fold', { n: 12, spin: 0.04 }),
      n('feedback', 'trail', { decay: 0.88, zoom: 0.005, mix: 0.6 }),
    ], [['seed', 'fold'], ['fold', 'trail']]),
  },
  {
    id: 'sacred-platonic-film', name: 'Platonic thin film', strength: 0.7,
    from: 'Raymarched Platonic solids in Holo\'s thin-film colour',
    line: 'A dodecahedron in oil-slick thin film turning on black; kicks pulse it, the highs shift the film, the motion lane morphs it toward the icosahedron.',
    graph: solo(n('platonic', 'solid', { form: 3, form2: 4, material: 0 }, [{ param: 'morph', source: 'motion', amount: 0.8, smooth: 0.8, curve: 'ease' }, { param: 'film', source: 'high', amount: 0.25, smooth: 0.2 }])),
  },
  {
    id: 'sacred-tesseract-chrome', name: 'Chrome tesseract', strength: 0.6, experimental: true,
    from: 'A hypercube turning in 4D, chrome on a spectral horizon',
    line: 'A chrome tesseract turning through the fourth dimension; the low end speeds the turn, the glow follows the level.',
    graph: chain([
      n('tesseract', 'hyper', { material: 1, spin: 0.5, dist: 4.5 }, [{ param: 'spin', source: 'low', amount: 0.1, smooth: 0.5 }, { param: 'glow', source: 'rms', amount: 0.2, smooth: 0.2 }]),
      n('scan', 'lines', { depth: 0.06, grain: 0.015 }),
    ], [['hyper', 'lines']]),
  },
  {
    id: 'sacred-kifs-glass', name: 'Thin-film fractal fold', strength: 0.6, experimental: true,
    from: 'A kaleidoscopic IFS fractal in thin film, with feedback trails',
    line: 'A thin-film KIFS fractal; the bass folds it deeper, kicks pulse it, slow trails smear it like a long exposure.',
    graph: chain([
      n('kifs', 'frac', { material: 0, film: 0.9, size: 0.85, spin: 0.25, dist: 3.4, glow: 1.2 }, [{ param: 'fold', source: 'low', amount: 0.35, smooth: 0.3, curve: 'ease' }]),
      n('feedback', 'trail', { decay: 0.8, zoom: 0.003, mix: 0.4 }),
    ], [['frac', 'trail']]),
  },
  {
    id: 'sacred-torus-tunnel', name: 'Torus tunnel', strength: 0.6, experimental: true,
    from: 'Repeated raymarched tori with the vesica piscis drawn over',
    line: 'A tunnel of chrome tori with the vesica piscis drawn over; the low end folds the tunnel, the highs shimmer the lines.',
    graph: {
      v: 1,
      nodes: [
        n('torus3d', 'tunnel', { repeat: 1, material: 1, dist: 3, tilt: 0.2, spin: 0.2 }, [{ param: 'fold', source: 'low', amount: 0.3, smooth: 0.3 }]),
        n('vesica', 'lens', { glow: 0.6, width: 1.2, film: 1 }, [{ param: 'hue', source: 'high', amount: 0.2, smooth: 0.3 }]),
        n('blend', 'mix', { mode: 2, amount: 0.8 }),
        n('output', 'out', { vignette: 0.5 }),
      ],
      edges: [{ from: 'tunnel', to: 'mix', port: 0 }, { from: 'lens', to: 'mix', port: 1 }, { from: 'mix', to: 'out', port: 0 }],
      out: 'out',
    },
  },
  // ---- the retro pack (modules/retro): one look each, its Intensity knob is the look node's `amount` ----
  {
    id: 'retro-newsreel-1938', name: 'Newsreel 1938', strength: 0.5,
    from: 'Old-time newsreels: a title card in a period serif over drifting smoke, on sepia film',
    line: 'A framed title card over slow smoke on sepia stock: grain, gate weave, scratches and dust; the lamp flickers with the level and the iris closes on the bar.',
    graph: {
      v: 1,
      nodes: [
        n('smoke', 'haze', {}, [], {}),
        n('text', 'card', {}, [], { text: 'ozo newsreel\nThe sound of 1938', font: 'serif' }),
        n('blend', 'mix', { mode: 2, amount: 1 }),
        n('newsreel', 'look', { amount: 0.85, irisBeat: 1 }, [{ param: 'flicker', source: 'rms', amount: 0.25, smooth: 0.1 }]),
        n('output', 'out', { vignette: 0.2, grain: 0.004 }),
      ],
      edges: [{ from: 'haze', to: 'mix', port: 0 }, { from: 'card', to: 'mix', port: 1 }, { from: 'mix', to: 'look', port: 0 }, { from: 'look', to: 'out', port: 0 }],
      out: 'out',
    },
  },
  {
    id: 'retro-crt-arcade', name: 'CRT Arcade', strength: 0.7,
    from: 'An arcade cabinet tube: Holo\'s spectrum waterfall on curved glass',
    line: 'The spectrum waterfall on a curved tube with scanlines, an aperture mask and phosphor glow; kicks push the glow, the sync bar rolls slowly up.',
    graph: chain([
      n('waterfall', 'spec', { speed: 2, grid: 0.7, glow: 1.3 }),
      n('crt', 'look', { amount: 0.9 }, [{ param: 'glow', source: 'kick', amount: 0.3, smooth: 0.08 }]),
    ], [['spec', 'look']], { vignette: 0.15 }),
  },
  {
    id: 'retro-vhs-tape', name: 'VHS Tape', strength: 0.6,
    from: 'A rental tape played one time too many: the warp nebula through a tired VCR',
    line: 'The warp nebula on worn tape: tracking bands drift down, the head-switch line tears the bottom, colour smears to the right; the highs stir the noise.',
    graph: chain([
      n('nebula', 'sky', { glow: 0.7, dark: 0.7 }),
      n('vhs', 'look', { amount: 0.85 }, [{ param: 'noise', source: 'high', amount: 0.25, smooth: 0.15 }]),
    ], [['sky', 'look']], { vignette: 0.3 }),
  },
  {
    id: 'retro-lofi-late-night', name: 'Lofi Late Night', strength: 0.5,
    from: 'The prism light leak (the stream view he loves) at 2 a.m.',
    line: 'The prism beam dimmed and warmed under a violet lamp, soft halation round it, fine grain; it breathes slowly with the level.',
    graph: chain([
      n('prism', 'beam', { glow: 0.8, scan: 0.04, drift: 0.2 }, [{ param: 'width', source: 'low', amount: 0.15, smooth: 0.4, curve: 'ease' }]),
      n('latenight', 'look', { amount: 0.85 }),
    ], [['beam', 'look']], { vignette: 0.4 }),
  },
  // ---- chrome voxels (voxel.ts): the first shader made under the shaders rule (Parcel shaders-vs-engines) ----
  {
    // Not loved: early enthusiasm + Change often / autopilot equal-peer fallback kept latching on it.
    // Still pickable by hand; just not in the loved rotation or !look station pool.
    id: 'voxel-chrome', name: 'Chrome voxel garden', strength: 0.7,
    from: 'An isometric chrome voxel prototype the owner pasted (a description only; rebuilt from scratch)',
    line: 'Chrome blocks under a violet sky, drifting past: the columns pump with the spectrum, the grid pulses and spreads on the beat, vines grow with the level, notes open blooms.',
    graph: solo(n('voxel', 'field', {}, [{ param: 'vine', source: 'rms', amount: 0.3, smooth: 0.6, curve: 'ease' }, { param: 'glow', source: 'low', amount: 0.15, smooth: 0.2 }]), { vignette: 0.25, grain: 0.004 }),
  },
  {
    id: 'voxel-shell', name: 'Hacker shell', strength: 0.75, director: 7,
    from: 'Chrome voxel garden driven by a terminal: the shell types the commands that steer it',
    line: 'A shell in a CRT terminal window types commands over the city, and each one really changes it: palette, finish, grid, vines, camera, pump. Now and then it types sudo rave and everything sweeps colour and pumps until it types exit.',
    graph: {
      v: 1,
      nodes: [
        n('voxel', 'field', {}, [{ param: 'vine', source: 'rms', amount: 0.3, smooth: 0.6, curve: 'ease' }]),
        n('text', 'shell', {}, [], { text: '', font: 'terminal' }),
        n('crt', 'tube', { amount: 0.85, curve: 0.12, roll: 0.25 }),
        n('window', 'term', {}),
        n('output', 'out', { vignette: 0.25, grain: 0.004 }),
      ],
      edges: [{ from: 'shell', to: 'tube', port: 0 }, { from: 'field', to: 'term', port: 0 }, { from: 'tube', to: 'term', port: 1 }, { from: 'term', to: 'out', port: 0 }],
      out: 'out',
    },
  },
  {
    id: 'voxel-ecto-bloom', name: 'Ecto bloom city', strength: 0.75,
    from: 'Chrome voxel garden in the ecto palette, no caption',
    line: 'A taller ecto city seen lower down: vines race up with the level and flower on every note in the note\'s colour; the low end lifts the blocks a little.',
    graph: solo(n('voxel', 'field', { palette: 1, height: 6, tilt: 0.5, zoom: 13, bloom: 0.9, lift: 0.4, growth: 1.2 }, [
      { param: 'vine', source: 'rms', amount: 0.35, smooth: 0.5, curve: 'ease' }, { param: 'pulse', source: 'kick', amount: 0.2, smooth: 0.05 },
    ]), { vignette: 0.3 }),
  },
  {
    id: 'voxel-overlay', name: 'Voxel overlay (see-through)', strength: 0.7,
    from: 'Chrome voxel garden with the ground dropped, for a stream overlay',
    line: 'Only the blocks, vines, grid and soft shadows, on a see-through ground: lay it over a camera or a game in a stream (folof-overlay.html?preset=voxel-overlay). Opaque black anywhere else.',
    graph: solo(n('voxel', 'field', { ground: 1, density: 0.35, zoom: 14, haze: 0 }, [{ param: 'vine', source: 'rms', amount: 0.3, smooth: 0.6, curve: 'ease' }]), { vignette: 0, grain: 0 }),
  },
];

export const DEFAULT_PRESET = 'prism-breathe';

export function presetById(id: string): Preset | undefined { return PRESETS.find((p) => p.id === id); }

/** Stream looks from folof: the loved presets (no camera), as viewer looks with a `folof:` id, so `!look` can pick them
 *  beside Holo's. The broadcast engine sends a `folof:` look to its folof layer. */
export const FOLOF_LOOK = 'folof:';
export function stationLooks(): { id: string; name: string }[] {
  return PRESETS.filter((p) => p.loved && !p.experimental).map((p) => ({ id: FOLOF_LOOK + p.id, name: p.name }));
}

/** A fresh terminal director for a preset that has one (Hacker shell), else null. */
export function directorFor(id: string): Director | null { const d = presetById(id)?.director; return d === undefined ? null : new Director(d); }

/** A fresh copy of a preset's graph (runners morph params in place, so never share one). */
export function presetGraph(id: string): Graph | null {
  const p = presetById(id);
  return p ? (JSON.parse(JSON.stringify(p.graph)) as Graph) : null;
}
