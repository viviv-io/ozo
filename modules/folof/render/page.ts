// The render page (render.html): draws a folof preset frame by frame at an exact size and hands each frame to the
// render server, waiting for its ack, so slow frames still come out smooth. Time is the frame number over the fps,
// never the wall clock; the audio analysis, MIDI notes and sections come from the job (analyse.py), so the picture
// follows the real track. No comfort slow-down here: the output is a file, watched later.
import { postEvent, clearEvents, type FolofEvent } from '../events';
import { SignalFeed, framesSource } from '../feed';
import { nodeDef } from '../nodes';
import { directorFor, presetGraph } from '../presets';
import { FolofRunner } from '../runner';

interface Job {
  preset: string; width: number; height: number; fps: number;
  /** Frames to draw (a loop's frames plus its crossfade tail). */
  frames: number;
  /** Frames in one loop (uLoop runs 0..1 over these), or 0 for a straight render. */
  loopFrames: number;
  strength: number;
  analysis: { fps: number; frames: { bands: number[]; wave: number[] }[]; events: FolofEvent[] };
}

const q = new URLSearchParams(location.search);
const server = q.get('server') ?? '';
const status = document.getElementById('status')!;
const say = (m: string) => { status.textContent = m; void fetch(`${server}/log`, { method: 'POST', body: m }).catch(() => undefined); };

async function run() {
  const job = (await (await fetch(`${server}/job`)).json()) as Job;
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  canvas.width = job.width; canvas.height = job.height;
  const runner = new FolofRunner(canvas, { scale: 1, pixelBudget: job.width * job.height + 1, preserve: true, onError: (id, m) => say(`shader error in ${id}: ${m}`) });
  const graph = presetGraph(job.preset);
  if (!graph) throw new Error(`no preset ${job.preset}`);
  runner.setGraph(graph);
  const director = directorFor(job.preset);
  clearEvents();
  let t = 0;
  const feed = new SignalFeed(framesSource(job.analysis.frames, job.analysis.fps, () => t));
  const events = [...job.analysis.events].sort((a, b) => a.at - b.at);
  let ei = 0, lastSection = -1;
  const dt = 1 / job.fps;
  const t0 = performance.now();
  for (let n = 0; n < job.frames; n++) {
    t = n / job.fps;
    while (ei < events.length && events[ei]!.at <= t + 1e-6) postEvent(events[ei++]!);
    const sig = feed.step(t, dt);
    if (sig.section !== lastSection) { if (lastSection >= 0) sectionChange(runner, graph, t, 4 * 60 / (sig.bpm ?? 120)); lastSection = sig.section; }
    director?.step(t, graph, (snap, sec, now) => runner.morphTo(snap, sec, now), false);
    runner.render({ t, dt, frame: n, loop: job.loopFrames ? n / job.loopFrames : undefined /* not wrapped: the tail frames continue past 1, so they follow on from the last loop frame */, strength: job.strength }, sig);
    const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png'));
    const r = await fetch(`${server}/frame?n=${n}`, { method: 'POST', body: blob });
    if (!r.ok) throw new Error(`server refused frame ${n}`);
    if (n % 30 === 0) say(`frame ${n + 1} of ${job.frames} (${((performance.now() - t0) / (n + 1)).toFixed(0)} ms a frame)`);
  }
  runner.dispose();
  await fetch(`${server}/done`, { method: 'POST' });
  say('done');
}

/** A new section: sacred figures morph to their next form over one bar; other looks turn their hue a little. */
function sectionChange(runner: FolofRunner, graph: NonNullable<ReturnType<typeof presetGraph>>, t: number, bar: number) {
  const snap: Record<string, number> = {};
  for (const n of graph.nodes) {
    const def = nodeDef(n.kind);
    if (!def) continue;
    const form = def.params.find((p) => p.id === 'form');
    if (def.family === 'sacred' && form) {
      const count = form.max + 1;
      if ((n.params.morph ?? 0) < 0.5) { n.params.form2 = (Math.round(n.params.form!) + 1) % count; snap[`${n.id}.morph`] = 1; }
      else { n.params.form = (Math.round(n.params.form2!) + 1) % count; snap[`${n.id}.morph`] = 0; }
    } else if ('hue' in n.params) snap[`${n.id}.hue`] = ((n.params.hue ?? 0) + 0.15) % 1;
  }
  runner.morphTo(snap, bar, t);
}

run().catch((e: Error) => { say(`failed: ${e.message}`); void fetch(`${server}/done?error=${encodeURIComponent(e.message)}`, { method: 'POST' }); });
