// Reactions: the stream answers chat without commands, gently. Activity (messages a minute, smoothed over ~45 s) lifts
// intensity, speed and Generate's energy within small caps; emoji and keywords lean the mood (drive or calm) and shift
// the hue; sparkles fire a particle burst (at most one every few seconds); a Super Chat, new member or subscriber fires
// a flourish. Nothing here can silence the music, strobe, or push past the calm setting.
import type { ChatKind } from './types';
import { moodScore, triggers } from './commands';

export interface ReactionCaps { intensity: number; speed: number; energy: number; hue: number; burstGapMs: number; flourishGapMs: number; ratePerMinuteFull: number }
export const CAPS: ReactionCaps = { intensity: 0.2, speed: 0.25, energy: 0.15, hue: 0.12, burstGapMs: 4000, flourishGapMs: 8000, ratePerMinuteFull: 60 };

export interface Nudges { intensity: number; speed: number; energy: number; hue: number; mood: number; rate: number; bursts: number; flourishes: number }

export class Reactions {
  /** Smoothed messages a minute, and mood (-1 calm .. 1 drive). */
  rate = 0; mood = 0; hue = 0;
  bursts = 0; flourishes = 0;
  private times: number[] = [];
  private lastBurst = -Infinity; private lastFlourish = -Infinity; private lastTick: number | null = null;
  private moodSum = 0; private moodN = 0;
  /** A local model's mood tag, when one is on (optional). */
  modelMood: number | null = null;
  constructor(public caps: ReactionCaps = CAPS, public tau = 45_000) {}

  add(text: string, kind: ChatKind, now: number) {
    this.times.push(now);
    const t = triggers(text);
    const m = moodScore(text); if (m) { this.moodSum += m; this.moodN++; }
    if (t.includes('hue')) this.hue = (this.hue + 0.02) % 1;
    if (t.includes('burst')) this.burst(now);
    if (kind !== 'text' && now - this.lastFlourish >= this.caps.flourishGapMs) { this.flourishes++; this.lastFlourish = now; }
  }
  burst(now: number) { if (now - this.lastBurst >= this.caps.burstGapMs) { this.bursts++; this.lastBurst = now; } }

  /** Advance the smoothing (call about once a second). */
  tick(now: number) {
    const dt = this.lastTick === null ? 1000 : Math.max(0, now - this.lastTick); this.lastTick = now;
    while (this.times.length && this.times[0] < now - 60_000) this.times.shift();
    const k = 1 - Math.exp(-dt / this.tau);
    this.rate += (this.times.length - this.rate) * k;
    const target = this.modelMood ?? (this.moodN ? this.moodSum / this.moodN : 0);
    this.mood += (Math.max(-1, Math.min(1, target)) - this.mood) * k;
    // the words decay: only the last minute or so counts
    this.moodSum *= 1 - k; this.moodN *= 1 - k; if (this.moodN < 0.05) { this.moodSum = 0; this.moodN = 0; }
  }

  /** What chat adds now, all within the caps. `calm` (0..1) scales everything down; 1 means barely anything. */
  nudges(calm = 0): Nudges {
    const c = this.caps, room = 1 - 0.8 * Math.max(0, Math.min(1, calm));
    const act = Math.min(1, this.rate / c.ratePerMinuteFull);
    const clamp = (v: number, cap: number) => Math.max(-cap, Math.min(cap, v)) * room;
    return {
      intensity: clamp(c.intensity * (0.6 * act + 0.4 * this.mood), c.intensity),
      speed: clamp(c.speed * (0.5 * act + 0.5 * this.mood), c.speed),
      // energy never drops below a quieter-but-playing floor: chat can calm it, never stop it
      energy: clamp(c.energy * (0.5 * act + 0.5 * this.mood), c.energy),
      hue: Math.min(c.hue, this.hue) * room,
      mood: this.mood, rate: this.rate, bursts: this.bursts, flourishes: this.flourishes,
    };
  }
}

export const moodWord = (m: number) => (m > 0.35 ? 'drive' : m < -0.35 ? 'calm' : 'steady');

/** Optional: a mood tag from a local model (Ollama on this machine only), once a minute. Off by default. */
export async function modelMood(texts: readonly string[], f: typeof fetch = fetch, url = 'http://127.0.0.1:11434'): Promise<number | null> {
  const u = new URL(url);
  if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname) || !texts.length) return null;
  try {
    const r = await f(new URL('/api/generate', u), { method: 'POST', signal: AbortSignal.timeout(20_000), body: JSON.stringify({
      model: 'qwen3:8b', stream: false, think: false,
      prompt: `Reply with exactly one word, calm, steady or drive, for the overall mood of these live chat messages:\n${texts.slice(-40).map((t) => '- ' + t.slice(0, 120)).join('\n')}`,
    }) });
    const j = (await r.json()) as { response?: string };
    const w = (j.response ?? '').toLowerCase();
    return /drive/.test(w) ? 0.7 : /calm/.test(w) ? -0.7 : /steady/.test(w) ? 0 : null;
  } catch { return null; }
}
