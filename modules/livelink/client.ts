// Live link, the page half: one event stream from the server, kept on globalThis so a hot update reuses it (no second
// stream, nothing near the audio bus). Holo and anything else read it per frame with liveLink.read(); React uses
// useLiveLink(). A window event "ozo:livelink" fires with each snapshot too.
import { useSyncExternalStore } from 'react';
import { EMPTY, beatAt, chipText, type LiveState } from './protocol';

export interface LinkSnapshot { listening: boolean; port: number; linked: boolean; at: number; state: LiveState; error?: string }

/** What a visual needs, now: the beat moves on between datagrams at the tempo. */
export interface LiveFrame {
  linked: boolean;
  playing: boolean;
  tempo: number;
  /** Song position in beats, extrapolated to now. */
  beat: number;
  /** 0..1 through the current beat (0 on the beat). */
  phase: number;
  /** 0..1 through the current bar. */
  barPhase: number;
  /** The louder of the track's two meters, 0..1. */
  level: number;
  scene: string;
  clip: string;
}

class Store {
  snap: LinkSnapshot = { listening: false, port: 0, linked: false, at: 0, state: EMPTY };
  /** performance.now() when the last snapshot arrived. */
  got = 0;
  subs = new Set<() => void>();
  es: EventSource | null = null;
  version = 0;

  ensure() {
    if (this.es || typeof EventSource === 'undefined') return;
    this.es = new EventSource('/api/livelink/stream');
    this.es.onmessage = (e) => {
      try { this.take(JSON.parse(e.data) as LinkSnapshot, performance.now()); } catch { /* a bad line */ }
    };
  }

  take(s: LinkSnapshot, now: number) {
    const changed = s.linked !== this.snap.linked || Math.round(s.state.tempo * 100) !== Math.round(this.snap.state.tempo * 100) || s.state.playing !== this.snap.state.playing;
    this.snap = s; this.got = now;
    if (changed) { this.version++; this.subs.forEach((f) => f()); }
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ozo:livelink', { detail: s }));
  }

  /** For a render loop: cheap, no allocation beyond the returned object. */
  read(now = typeof performance !== 'undefined' ? performance.now() : Date.now()): LiveFrame {
    this.ensure();
    const st = this.snap.state;
    const beat = beatAt(st, this.got, now);
    const n = Math.max(1, st.sig[0]) * (4 / Math.max(1, st.sig[1]));
    const phase = ((beat % 1) + 1) % 1;
    const barPhase = (((beat % n) + n) % n) / n;
    return { linked: this.snap.linked, playing: st.playing, tempo: st.tempo, beat, phase, barPhase, level: Math.max(st.level[0], st.level[1]), scene: st.scene, clip: st.clip };
  }

  subscribe(f: () => void) { this.ensure(); this.subs.add(f); return () => { this.subs.delete(f); }; }
}

const G = globalThis as unknown as { __ozoLiveLink?: Store };
export const liveLink: Store = (G.__ozoLiveLink ??= new Store());

/** Re-renders when linked, tempo or play state change (not every beat). */
export function useLiveLink(): LinkSnapshot {
  useSyncExternalStore((f) => liveLink.subscribe(f), () => liveLink.version);
  return liveLink.snap;
}

export const liveChipText = (s: LinkSnapshot) => chipText(s.linked, s.state);

/** Plays notes on the Live track holding the device (Keys or Progressions can call this). */
export async function sendLiveNotes(notes: { pitch: number; velocity?: number; ms?: number }[]): Promise<number> {
  try {
    const r = await fetch('/api/livelink/notes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notes }) });
    return r.ok ? ((await r.json()) as { sent: number }).sent : 0;
  } catch { return 0; }
}
