// The fm page's capture sinks in a build: download only. vite.fm.ts points modules/capture's './sinks' here when
// building, so the app's server routes (Staging, the Library) are not even named in the public page. Everything
// else of sinks.ts passes through unchanged.
export * from '../capture/sinks';
import { type CaptureSink, downloadSink } from '../capture/core';

export function captureSinks(): CaptureSink[] { return [downloadSink('Download')]; }
