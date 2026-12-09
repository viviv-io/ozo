// Dev-server helper (Vite 5847): real platform viewer counts without restarting the station on 47137.
// Rewrites /api/broadcast/status and /api/broadcast/screen so cockpit + overlays never see SIM totals from the
// long-lived encoder process. Same Viewers class the station uses after a restart.
import type { ViewerView } from './viewers';
import { Viewers } from './viewers';
import { readConfig } from './config';
import { readChatConfig } from './chat/youtube';
import { readSecret } from './keychain';

let viewers: Viewers | null = null;
let lastTick = 0;

function ensure(): Viewers {
  if (viewers) return viewers;
  viewers = new Viewers({
    secret: (s) => readSecret(s),
    ids: () => {
      const cfg = readConfig();
      return {
        twitch: cfg.twitch.channel,
        youtube: readChatConfig().videoId,
        kick: cfg.kick.channel,
      };
    },
  });
  return viewers;
}

/** Fresh real counts (ticks at most once a second; platform polls stay on Viewers' 60 s cadence). */
export async function liveViewerView(now = Date.now()): Promise<ViewerView> {
  const v = ensure();
  if (now - lastTick >= 1_000) {
    lastTick = now;
    v.tick('live', { twitch: true, youtube: true, kick: true });
  }
  // Give in-flight fetches a beat on first call.
  const snap = v.view();
  if (snap.twitch.at == null && snap.kick.at == null && snap.youtube.at == null && snap.twitch.why == null && snap.kick.why == null) {
    await new Promise((r) => setTimeout(r, 120));
  }
  return v.view();
}
