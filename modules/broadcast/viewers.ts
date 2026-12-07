// Live viewer counts for the overlay and the dashboard. Real counts are read only while the station is live on a
// platform; in local test mode (test sink or file) a clearly labelled simulated count stands in; otherwise nothing.
//  - Twitch: Helix GET /helix/streams?user_login=<channel> → data[0].viewer_count (empty data: not live). Needs an
//    app client id and an app access token, both in one Keychain item `ozo-twitch-api` as "<client_id>:<token>",
//    added by the owner. Read every 60 s, far inside Helix's 800 points a minute.
//  - YouTube: videos.list part=liveStreamingDetails id=<video id> → concurrentViewers (1 quota unit a read). Uses
//    the API key the chat adapter uses (`ozo-youtube-api-key`) and chat.youtube.videoId from station.json. Read every
//    60 s: 1,440 units a day of the 10,000, counted per Pacific day and shown on the dashboard.
// Without a credential (or a channel / video id) the count for that platform stays null: never a made-up number.
// Credentials are read when the station goes live, held in memory, sent only to their platform and redacted from errors.
import { redact } from './ffmpeg';
import { pacificDay } from './chat/youtube';

export const VIEWER_SERVICES = { twitch: 'ozo-twitch-api', youtube: 'ozo-youtube-api-key' } as const;
export const VIEWER_POLL_MS = 60_000;
const SIM_EVERY_MS = 5_000;
const YT_DAILY = 10_000;

export type ViewerMode = 'off' | 'sim' | 'live';
export interface PlatformViewers { n: number | null; at: number | null; why: string | null }
export interface ViewerView {
  /** The overlay's number: the sum of the platforms that have one, or the simulated count; null shows nothing. */
  total: number | null;
  sim: boolean;
  twitch: PlatformViewers;
  youtube: PlatformViewers & { quota: { day: string; used: number; budget: number } };
}
export interface ViewerDeps {
  fetch?: typeof fetch;
  secret: (service: string) => string | null;
  /** The Twitch login and the YouTube video id (station.json). */
  ids: () => { twitch: string | null; youtube: string | null };
  now?: () => number;
  rand?: () => number;
}

const fresh = (): PlatformViewers => ({ n: null, at: null, why: null });

export class Viewers {
  private mode: ViewerMode = 'off';
  private on = { twitch: false, youtube: false };
  private tw = fresh(); private yt = fresh();
  private quota = { day: '', used: 0 };
  private sim: number | null = null; private simAt = 0;
  private next = { twitch: 0, youtube: 0 };
  private creds: { twitch: { id: string; token: string } | null; youtube: string | null } = { twitch: null, youtube: null };
  private busy = { twitch: false, youtube: false };
  private now: () => number; private rand: () => number;
  constructor(private d: ViewerDeps) { this.now = d.now ?? Date.now; this.rand = d.rand ?? Math.random; }

  /** Once a second. mode: off (not streaming), sim (local test sink or file), live (on these platforms). */
  tick(mode: ViewerMode, platforms: { twitch: boolean; youtube: boolean } = { twitch: false, youtube: false }) {
    const t = this.now();
    if (mode !== this.mode || platforms.twitch !== this.on.twitch || platforms.youtube !== this.on.youtube) this.switchTo(mode, platforms);
    if (mode === 'sim' && t - this.simAt >= SIM_EVERY_MS) {
      // a gentle random walk, clearly labelled sim wherever it shows
      this.simAt = t;
      const cur = this.sim ?? 12 + Math.floor(this.rand() * 20);
      this.sim = Math.max(3, Math.min(400, Math.round(cur + (this.rand() - 0.45) * Math.max(2, cur * 0.08))));
    }
    if (mode !== 'live') return;
    if (this.on.twitch && t >= this.next.twitch && !this.busy.twitch) { this.next.twitch = t + VIEWER_POLL_MS; void this.readTwitch(); }
    if (this.on.youtube && t >= this.next.youtube && !this.busy.youtube) { this.next.youtube = t + VIEWER_POLL_MS; void this.readYouTube(); }
  }

  private switchTo(mode: ViewerMode, platforms: { twitch: boolean; youtube: boolean }) {
    this.mode = mode; this.on = mode === 'live' ? { ...platforms } : { twitch: false, youtube: false };
    this.tw = fresh(); this.yt = fresh(); this.next = { twitch: 0, youtube: 0 };
    if (mode !== 'sim') this.sim = null;
    this.creds = { twitch: null, youtube: null };
    if (mode !== 'live') return;
    const ids = this.d.ids();
    if (this.on.twitch) {
      const raw = this.d.secret(VIEWER_SERVICES.twitch), i = raw ? raw.indexOf(':') : -1;
      if (!raw || i < 1) this.tw.why = `no Twitch API credential in the Keychain (${VIEWER_SERVICES.twitch}, "<client id>:<app token>")`;
      else if (!ids.twitch) this.tw.why = 'no Twitch channel in station.json (twitch.channel)';
      else this.creds.twitch = { id: raw.slice(0, i).trim(), token: raw.slice(i + 1).trim().replace(/^oauth:/i, '') };
    }
    if (this.on.youtube) {
      const key = this.d.secret(VIEWER_SERVICES.youtube);
      if (!key) this.yt.why = `no YouTube API key in the Keychain (${VIEWER_SERVICES.youtube})`;
      else if (!ids.youtube) this.yt.why = 'no video id in station.json (chat.youtube.videoId)';
      else this.creds.youtube = key;
    }
  }
  private secrets = () => [this.creds.twitch?.id ?? null, this.creds.twitch?.token ?? null, this.creds.youtube];
  private err(e: unknown) { return redact(e instanceof Error ? e.message : String(e), this.secrets()).replace(/key=[^&\s]+/g, 'key=****'); }

  private async readTwitch() {
    const c = this.creds.twitch, login = this.d.ids().twitch;
    if (!c || !login) return;
    this.busy.twitch = true;
    try {
      const r = await (this.d.fetch ?? fetch)(`https://api.twitch.tv/helix/streams?user_login=${encodeURIComponent(login)}`, { headers: { 'Client-Id': c.id, Authorization: `Bearer ${c.token}` } });
      if (!r.ok) throw new Error(`Twitch answered ${r.status}${r.status === 401 ? ' (the app token has expired or is wrong)' : ''}`);
      const j = (await r.json()) as { data?: { viewer_count?: number }[] };
      const n = j.data?.[0]?.viewer_count;
      this.tw = { n: typeof n === 'number' ? n : null, at: this.now(), why: typeof n === 'number' ? null : 'not live on Twitch yet' };
    } catch (e) { this.tw = { ...this.tw, why: this.err(e) }; } finally { this.busy.twitch = false; }
  }

  private async readYouTube() {
    const key = this.creds.youtube, id = this.d.ids().youtube;
    if (!key || !id) return;
    const day = pacificDay(this.now());
    if (day !== this.quota.day) this.quota = { day, used: 0 };
    this.busy.youtube = true;
    try {
      this.quota.used += 1;
      const r = await (this.d.fetch ?? fetch)(`https://youtube.googleapis.com/youtube/v3/videos?part=liveStreamingDetails&id=${encodeURIComponent(id)}&key=${encodeURIComponent(key)}`);
      if (!r.ok) throw new Error(`YouTube answered ${r.status}${r.status === 403 ? ' (quota or key)' : ''}`);
      const j = (await r.json()) as { items?: { liveStreamingDetails?: { concurrentViewers?: string } }[] };
      const v = j.items?.[0]?.liveStreamingDetails?.concurrentViewers, n = v === undefined ? null : Number(v);
      this.yt = { n: n !== null && isFinite(n) ? n : null, at: this.now(), why: n === null ? 'not live on YouTube yet' : null };
    } catch (e) { this.yt = { ...this.yt, why: this.err(e) }; } finally { this.busy.youtube = false; }
  }

  view(): ViewerView {
    const day = pacificDay(this.now()), used = day === this.quota.day ? this.quota.used : 0;
    const parts = [this.tw.n, this.yt.n].filter((n): n is number => n !== null);
    const total = this.mode === 'sim' ? this.sim : this.mode === 'live' && parts.length ? parts.reduce((a, b) => a + b, 0) : null;
    return { total, sim: this.mode === 'sim', twitch: { ...this.tw }, youtube: { ...this.yt, quota: { day, used, budget: YT_DAILY } } };
  }
}
