// ozo's capture sinks.
//  - dev server (the owner's install): Staging, via the dev-only /api/capture route (a new stg id; nothing reaches
//    the Pool without the owner's yes), then a download.
//  - the app's built flavours (full, offline, no-agent, each with its own local server): Keep, into the user's own
//    library (/api/library/keep: their captures folder, which the Library lists), then a download.
//  - static public builds (the fm demo, the splash site): download only (pass `staticSite`).
// The staging sink sits behind __OZO_DEV__, so no built flavour carries it or its address.
import { type CaptureSink, downloadSink, httpSink } from './core';

export function captureSinks(o: { staticSite?: boolean } = {}): CaptureSink[] {
  if (o.staticSite) return [downloadSink('Download')];
  if (__OZO_DEV__) return [httpSink('/api/capture', 'Save to Staging', 'staging'), downloadSink('Download')];
  return [httpSink('/api/library/keep', 'Keep in Library', 'library'), downloadSink('Download')];
}

export const keepLabel = (s: CaptureSink | undefined): string =>
  s?.id === 'staging' ? 'Capture to Staging' : s?.id === 'library' ? 'Keep' : 'Capture';
