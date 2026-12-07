// Engine icons: every engine has one, the treatments switch, Reduce Motion stays still, and a foil shader that can't
// compile falls back to the CSS foil.
import { describe, expect, mock, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { INSTRUMENTS } from '../../../modules/instruments/registry';
import { Glyph } from '../../ui/glyphs';
import { allFiles, OUT } from './build';
import { compileFoil, createFoilRenderer, foilColours, FOIL_SPECTRUM } from './holoFoil';
import { DEFAULT_TREATMENT, ENGINES, TREATMENTS, cutFor, engineByName, engineIconUri } from './index';
import { DEFAULT_ICON_PREFS, parseIconPrefs } from './prefs';
import { engineSvg } from './render';

// maia-ui is linked with its own React copy, so its hooks can't run under this test's renderer. TiltCard has its own
// tests in maia-ui; here a stand-in with the same markup contract checks how EngineIcon uses it.
mock.module('maia-ui', () => ({
  useReducedMotion: () => false,
  TiltCard: ({ children, className, reducedMotion, label }: { children: React.ReactNode; className?: string; reducedMotion?: boolean; label?: string }) => (
    <div className={['tilt', reducedMotion ? 'is-still' : '', className].filter(Boolean).join(' ')} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <div className="tilt-card">{children}</div>
    </div>
  ),
}));
const { EngineIcon } = await import('./EngineIcon');

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const svgOf = (uri: string) => decodeURIComponent(uri.replace(/^data:image\/svg\+xml;charset=utf-8,/, ''));

describe('every engine has an icon', () => {
  test('each Instruments registry engine finds its glyph by its public name', () => {
    for (const def of INSTRUMENTS) {
      const e = engineByName(def.name) ?? engineByName(def.id);
      expect(e, `${def.id} (${def.name})`).toBeTruthy();
      expect(e!.parts.length).toBeGreaterThan(0);
    }
  });
  test('names are unique palindromes (or a pending working label) and lookups by code work', () => {
    const names = ENGINES.map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
    for (const e of ENGINES) if (e.status !== 'name pending') expect(e.name).toBe([...e.name].reverse().join(''));
    expect(engineByName('three-osc')?.name).toBe('wawaw');
    expect(engineByName('chip-keys')?.name).toBe('pipip');
    expect(engineByName('nope')).toBeUndefined();
  });
  test('every glyph keeps one clear shape at 16 px (something left after detail is dropped)', () => {
    for (const e of ENGINES) expect(e.parts.filter((p) => !p.detail).length, e.name).toBeGreaterThan(0);
  });
  test('the SVG files in ./svg match the glyph data (run build.ts after editing engines.ts)', () => {
    const want = allFiles();
    const have = readdirSync(OUT).filter((f) => f.endsWith('.svg'));
    expect(have.sort()).toEqual([...want.keys()].sort());
    for (const [name, svg] of want) expect(readFileSync(join(OUT, name), 'utf8'), name).toBe(svg);
  });
});

describe('treatments', () => {
  test('C is the default', () => {
    expect(DEFAULT_TREATMENT).toBe('C');
    expect(DEFAULT_ICON_PREFS.treatment).toBe('C');
    expect(parseIconPrefs(null).treatment).toBe('C');
  });
  test('the saved preference switches the treatment, and junk falls back field by field', () => {
    expect(parseIconPrefs('{"treatment":"A","hover":false,"intensity":0.5}')).toEqual({ treatment: 'A', hover: false, intensity: 0.5 });
    expect(parseIconPrefs('{"treatment":"Z","intensity":9}')).toEqual({ treatment: 'C', hover: true, intensity: 1 });
    expect(parseIconPrefs('not json')).toEqual(DEFAULT_ICON_PREFS);
  });
  test('each treatment draws a different icon, and the prop picks it', () => {
    const e = engineByName('vovov')!;
    const svgs = TREATMENTS.map((t) => engineSvg(e, t.id));
    expect(new Set(svgs).size).toBe(4);
    for (const t of TREATMENTS) {
      const out = html(<EngineIcon engine="vovov" treatment={t.id} size={48} />);
      expect(out).toContain(`data-treatment="${t.id}"`);
      expect(svgOf(out.match(/src="([^"]+)"/)![1]!.replaceAll('&amp;', '&'))).toContain(`(${t.name})`);
    }
    expect(html(<EngineIcon engine="vovov" />)).toContain('data-treatment="C"');
  });
  test('sizes pick the cut: the 16 px cut up to 24, mono on request', () => {
    expect(cutFor(16)).toBe('sm');
    expect(cutFor(24)).toBe('sm');
    expect(cutFor(32)).toBe('full');
    expect(svgOf(engineIconUri(engineByName('tumut')!, 'C', 'sm'))).toContain('small');
    const mono = html(<EngineIcon engine="tumut" cut="mono" size={14} />);
    expect(mono).toContain('stroke="currentColor"');
    expect(mono).not.toContain('<img');
  });
  test('idle icons are still: the still cut turns its own animation off', () => {
    const e = engineByName('wawaw')!;
    expect(engineSvg(e, 'C', 'full', true)).toContain('.m{animation:none!important}.g{opacity:0!important}</style>');
    expect(engineSvg(e, 'C', 'full', false)).not.toContain('.m{animation:none!important}.g{opacity:0!important}</style>');
  });
  test('the rail glyph for an engine page is the engine mono glyph', () => {
    expect(html(<Glyph name="engine:pipip" />)).toContain('data-engine="pipip"');
    expect(html(<Glyph name="tracker" />)).not.toContain('data-engine');
  });
});

describe('hover: tilt and foil', () => {
  test('interactive icons sit on a tilt card; decorative without a label', () => {
    const out = html(<EngineIcon engine="ziriz" interactive size={52} />);
    expect(out).toContain('class="tilt ei ei-holo ei-C');
    expect(out).toContain('aria-hidden="true"');
    expect(out).toContain('ei-still');
  });
  test('Reduce Motion: no tilt (still card), no animated icon', () => {
    const out = html(<EngineIcon engine="ziriz" interactive reducedMotion />);
    expect(out).toContain('is-still');
    expect(out).not.toContain('ei-live');
  });
  test('a label makes it an image with that name', () => {
    expect(html(<EngineIcon engine="ziriz" interactive label="ziriz, FM synth" />)).toContain('aria-label="ziriz, FM synth"');
  });
});

describe('foil shader fallback', () => {
  const fakeGl = (ok: { compile: boolean; link: boolean }) => {
    const calls: string[] = [];
    const gl = {
      VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4, ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, TRIANGLES: 8, COLOR_BUFFER_BIT: 9,
      createShader: () => ({}), shaderSource: () => {}, compileShader: () => calls.push('compile'),
      getShaderParameter: () => ok.compile, getShaderInfoLog: () => 'nope', createProgram: () => ({}), attachShader: () => {},
      linkProgram: () => calls.push('link'), getProgramParameter: () => ok.link, getProgramInfoLog: () => 'nope',
      getUniformLocation: () => ({}), useProgram: () => {}, createBuffer: () => ({}), bindBuffer: () => {}, bufferData: () => {},
      getAttribLocation: () => 0, enableVertexAttribArray: () => {}, vertexAttribPointer: () => {}, uniform3fv: () => {}, clearColor: () => {},
    };
    return { gl: gl as unknown as WebGLRenderingContext, calls };
  };
  const canvasWith = (gl: unknown) => ({ getContext: () => gl, width: 0, height: 0 }) as unknown as HTMLCanvasElement;
  const quiet = <T,>(f: () => T) => { const w = console.warn; console.warn = () => {}; try { return f(); } finally { console.warn = w; } };

  test('no WebGL: no renderer (the CSS foil is used)', () => {
    expect(createFoilRenderer(canvasWith(null), () => 0, () => [...FOIL_SPECTRUM])).toBeNull();
    expect(compileFoil(null)).toBeNull();
  });
  test('a shader that does not compile, or a program that does not link: no renderer', () => {
    expect(quiet(() => createFoilRenderer(canvasWith(fakeGl({ compile: false, link: true }).gl), () => 0, () => [...FOIL_SPECTRUM]))).toBeNull();
    expect(quiet(() => createFoilRenderer(canvasWith(fakeGl({ compile: true, link: false }).gl), () => 0, () => [...FOIL_SPECTRUM]))).toBeNull();
  });
  test('a good context gives a renderer that runs only while tiles are attached', () => {
    const { gl } = fakeGl({ compile: true, link: true });
    let queued = 0;
    const r = createFoilRenderer(canvasWith(gl), () => ++queued, () => [...FOIL_SPECTRUM])!;
    expect(r).toBeTruthy();
    expect(r.active).toBe(0);
    expect(queued).toBe(0); // idle: nothing scheduled
    const tile = { canvas: canvasWith(null), x: 0.5, y: 0.5, on: 1, intensity: 0.8, seed: 1 };
    r.attach(tile);
    expect(r.active).toBe(1);
    expect(queued).toBe(1);
    r.detach(tile);
    expect(r.active).toBe(0);
  });
  test('the CSS fallback is what an SSR or no-WebGL page draws', () => {
    // No document here, so the shared renderer is null and the tile is marked for the CSS foil.
    expect(html(<EngineIcon engine="dusud" interactive />)).toContain('data-foil="css"');
  });
  test('foil colours: theme overrides where set, the viviv spectrum otherwise', () => {
    expect(foilColours(() => '')).toEqual([...FOIL_SPECTRUM]);
    expect(foilColours((n) => (n === '--engine-foil-2' ? ' #112233' : 'junk'))).toEqual(['#7cf3ff', '#112233', '#ff8fd6', '#ffd59a']);
  });
});
