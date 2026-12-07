// Drafts each engine's cheat-sheet notes with a local model (Ollama qwen3:8b, no paid credits), then checks every
// line against the engine's real params before keeping it: unknown param ids are dropped, sweet spots are clipped to
// the param's range (or dropped when outside it), recipe values must sit in range and are snapped to the step, and
// any "words" line holding a number is dropped (numbers come from the spec, never from the model).
//   bun modules/cheatsheets/tools/draft.ts [engineId ...]   (Nova's Ollama; OLLAMA_HOST may name another remote host)
// The model's raw answers are kept in drafts/<id>.raw.json; RECHECK=1 re-runs only the checks on them (no model).
import { INSTRUMENTS } from '../../instruments/registry';
import { ENGINE_PARAMS, paramsFor } from '../engines';
import { checkDraft, type EngineNotes } from '../sheet';

// No local models on this Mac (owner, 6 Dec 2026): drafts run on Nova's Ollama over the tailnet, never on loopback.
const HOST = process.env.OLLAMA_HOST ?? 'http://127.0.0.1:11434';
if (/127\.0\.0\.1|localhost|\[::1\]/.test(HOST)) { console.error('draft: no local models on this Mac; use Nova (OLLAMA_HOST unset)'); process.exit(2); }
const MODEL = 'qwen3:8b';
const ids = process.argv.slice(2).length ? process.argv.slice(2) : [...new Set([...Object.keys(ENGINE_PARAMS), ...INSTRUMENTS.map((d) => d.id)])];

async function ask(prompt: string): Promise<unknown> {
  const r = await fetch(`${HOST}/api/generate`, { method: 'POST', timeout: false, body: JSON.stringify({ model: MODEL, prompt, stream: false, format: 'json', think: false, options: { temperature: 0.3, num_ctx: 16384 } }) });
  const j = await r.json() as { response: string };
  return JSON.parse(j.response);
}

for (const id of ids) {
  const def = INSTRUMENTS.find((d) => d.id === id)!;
  const params = await paramsFor(id);
  const list = params.map((p) => `${p.id} | ${p.group} / ${p.label} | ${p.options ? `choices: ${p.options.join(', ')}` : `${p.min}..${p.max}${p.unit ? ' ' + p.unit : ''}, default ${p.default}`}`).join('\n');
  const prompt = `You write a short cheat sheet that teaches a beginner one synth engine. Engine: ${def.name} (${def.subtitle}). ${def.kind} ${def.about}
Its params, one per line as "id | group / label | range":
${list}

Reply with JSON only:
{"overview": "two plain sentences on how to get a sound out of it",
 "params": {"<id>": {"words": "what this control does, plain words, max 14 words, NO digits", "sweet": [low, high]}},
 "recipes": [{"title": "3-5 words", "listen": "one sentence: what to listen for", "set": {"<id>": value}}]}
Cover every id above in "params". "sweet" is the narrower part of the range most good patches use (never the whole range), inside the range; for choices give index numbers. Words never mention numbers or oscillator numbers. Give three recipes of two to four settings each, values are numbers inside the ranges (a choice is its index number, counting from 0). British spelling, no hype.`;
  const t0 = Date.now();
  try {
    const raw = process.env.RECHECK ? JSON.parse(await Bun.file(new URL(`../drafts/${id}.raw.json`, import.meta.url)).text()) : await ask(prompt);
    if (!process.env.RECHECK) await Bun.write(new URL(`../drafts/${id}.raw.json`, import.meta.url), JSON.stringify(raw, null, 1) + '\n');
    const { notes, rejected } = checkDraft(id, params, raw);
    const out: EngineNotes = { ...notes, provenance: { model: MODEL, host: HOST.includes('nova') ? 'nova' : 'remote', drafted: new Date().toISOString().slice(0, 10), checked: 'tools/draft.ts checkDraft against PARAMS', rejected } };
    await Bun.write(new URL(`../notes/${id}.json`, import.meta.url), JSON.stringify(out, null, 1) + '\n');
    console.log(`${id}: ${Object.keys(notes.params).length}/${params.length} params, ${notes.recipes.length} recipes, ${rejected.length} rejected, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  } catch (e) { console.log(`${id}: failed (${(e as Error).message})`); }
}
