// Renders the retro pack's sounds (modules/retro/sounds.ts) to 24-bit WAVs and, with --stage, adds each to the
// project's Staging as a waiting sound (`Staging/stage.py add`), never the Pool. One command, prints every step.
//
//   bun modules/retro/tools/render-sounds.ts <out-dir> [--stage <project-root>] [--only id,id]
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { encodeWav } from '../../capture/core/audio';
import { RETRO_SOUNDS, renderSound } from '../sounds';

const args = process.argv.slice(2);
const out = args[0];
if (!out || out.startsWith('--')) { console.error('usage: render-sounds.ts <out-dir> [--stage <project-root>] [--only id,id]'); process.exit(2); }
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const stageRoot = flag('--stage');
const only = flag('--only')?.split(',');
mkdirSync(out, { recursive: true });

for (const s of RETRO_SOUNDS) {
  if (only && !only.includes(s.id)) continue;
  const t0 = performance.now();
  process.stdout.write(`▸ ${s.id}: synthesising… `);
  const a = renderSound(s.id)!;
  const file = join(out, `retro ${s.name}${s.bpm ? ` ${s.bpm}` : ''}.wav`);
  await Bun.write(file, encodeWav(a, 24));
  console.log(`${(a.left.length / a.sampleRate).toFixed(2)} s in ${((performance.now() - t0) / 1000).toFixed(1)} s → ${file}`);
  if (stageRoot) {
    const cmd = ['python3', join(stageRoot, 'Staging/stage.py'), 'add', file, '--type', s.type, '--name', `retro ${s.name}`, '--family', 'ozo retro pack', '--origin', 'made',
      '--source', 'ozo retro pack (modules/retro/sounds.ts, synthesised in code, no samples; old-time colour by yesey)', '--tags', s.tags, '--why', s.line,
      ...(s.bpm ? ['--bpm', String(s.bpm)] : []), ...(s.key ? ['--key', s.key] : [])];
    const p = Bun.spawnSync(cmd, { cwd: stageRoot });
    console.log(`  staged: ${new TextDecoder().decode(p.stdout).trim() || new TextDecoder().decode(p.stderr).trim()}`);
    if (p.exitCode !== 0) process.exit(1);
  }
}
console.log('✓ done');
