// The station's event log: start, stop, reconnects, reloads, warnings. One JSON line each in the app's ignored data
// folder (data/broadcast/events.jsonl), redacted before it is written, so no secret can reach the file.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { redact } from './ffmpeg';

export type EventKind = 'start' | 'stop' | 'live' | 'reconnect' | 'error' | 'warn' | 'reload' | 'page' | 'track' | 'info';
export interface StationEvent { t: number; kind: EventKind; msg: string }

export class EventLog {
  readonly recent: StationEvent[] = [];
  constructor(readonly file: string | null, private secrets: () => (string | null)[] = () => [], private keep = 300) {
    if (file && existsSync(file)) {
      try { for (const l of readFileSync(file, 'utf8').trim().split('\n').slice(-keep)) { if (l) this.recent.push(JSON.parse(l)); } } catch { /* start fresh */ }
    }
  }
  add(kind: EventKind, msg: string, t = Date.now()): StationEvent {
    const e = { t, kind, msg: redact(String(msg), this.secrets()).slice(0, 500) };
    this.recent.push(e);
    if (this.recent.length > this.keep) this.recent.splice(0, this.recent.length - this.keep);
    if (this.file) {
      try {
        mkdirSync(dirname(this.file), { recursive: true });
        if (existsSync(this.file) && statSync(this.file).size > 5_000_000) renameSync(this.file, this.file.replace(/\.jsonl$/, '.1.jsonl'));
        appendFileSync(this.file, JSON.stringify(e) + '\n');
      } catch { /* the log never stops the station */ }
    }
    return e;
  }
}
