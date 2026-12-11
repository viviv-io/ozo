// Live viewer counts for the overlay and the dashboard. Real counts only — never a made-up SIM total.
//  - Twitch: Helix GET /helix/streams when Keychain `ozo-twitch-api` holds "<client_id>:<app token>"; otherwise the
//    same public GraphQL the logged-out Twitch site uses (Client-Id only, no account). Read every 60 s.
//  - YouTube: videos.list part=liveStreamingDetails when `ozo-youtube-api-key` is present + a video id. Without a key,
//    the count stays null (blank / —), never invented. 1 quota unit a read, budget shown on the dashboard.
//  - Kick: GET https://kick.com/api/v2/channels/<slug> (public; livestream.viewer_count while live). No Keychain item.
// Without a channel / slug / video id the count for that platform stays null. Credentials stay in memory and are
// redacted from errors. Local test sink never invents a stand-in number.
import { redact } from './ffmpeg';
import { pacificDay } from './chat/youtube';

export const VIEWER_SERVICES = { twitch: 'ozo-twitch-api', youtube: 'ozo-youtube-api-key' } as const;
export const VIEWER_POLL_MS = 60_000;
const YT_DAILY = 10_000;
/** Public Client-Id the Twitch website sends for logged-out GraphQL (viewer count only; not an owner secret). */
export const TWITCH_WEB_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';

export type ViewerMode = 'off' | 'live';
export interface PlatformViewers { n: number | null; at: number | null; why: string | null }
export interface ViewerView {
  /** Sum of platforms that have a real count; null shows nothing on the overlay. */
  total: number | null;
  /** Always false: simulated totals were removed (kept so older clients keep parsing). */
  sim: false;
  twitch: PlatformViewers;
  youtube: PlatformViewers & { quota: { day: string; used: number; budget: number } };
  kick: PlatformViewers;
}
export interface ViewerDeps {
  fetch?: typeof fetch;
  secret: (service: string) => string | null;
  /** Twitch login, YouTube video id, Kick channel slug (station.json / chat config). */
  ids: () => { twitch: string | null; youtube: string | null; kick: string | null };
  now?: () => number;
}

const fresh = (): PlatformViewers => ({ n: null, at: null, why: null });
const LOGIN = /^[a-z0-9_]{3,25}$/;
const SLUG = /^[a-z0-9_-]{3,25}$/;

export class Viewers {
  private mode: ViewerMode = 'off';
  private on = { twitch: false, youtube: false, kick: false };
  private tw = fresh(); private yt = fresh(); private ki = fresh();
  private quota = { day: '', used: 0 };
  private next = { twitch: 0, youtube: 0, kick: 0 };
  private creds: { twitch: { id: string; token: string } | null; youtube: string | null } = { twitch: null, youtube: null };
  private busy = { twitch: false, youtube: false, kick: false };
  private now: () => number;
  constructor(private d: ViewerDeps) { this.now = d.now ?? Date.now; }

  /** Once a second. mode: off (not streaming), live (read these platforms — real counts or blank). */
  tick(mode: ViewerMode, platforms: { twitch?: boolean; youtube?: boolean; kick?: boolean } = { twitch: true, youtube: true, kick: true }) {
    const want = {
      twitch: platforms.twitch !== false,
      youtube: platforms.youtube !== false,
      kick: platforms.kick !== false,
    };
    const t = this.now();
    if (mode !== this.mode || want.twitch !== this.on.twitch || want.youtube !== this.on.youtube || want.kick !== this.on.kick) {
      this.switchTo(mode, want);
    }
    if (mode !== 'live') return;
    if (this.on.twitch && t >= this.next.twitch && !this.busy.twitch) { this.next.twitch = t + VIEWER_POLL_MS; void this.readTwitch(); }
    if (this.on.youtube && t >= this.next.youtube && !this.busy.youtube) { this.next.youtube = t + VIEWER_POLL_MS; void this.readYouTube(); }
    if (this.on.kick && t >= this.next.kick && !this.busy.kick) { this.next.kick = t + VIEWER_POLL_MS; void this.readKick(); }
  }

  private switchTo(mode: ViewerMode, platforms: { twitch: boolean; youtube: boolean; kick: boolean }) {
    this.mode = mode;
    this.on = mode === 'live' ? { ...platforms } : { twitch: false, youtube: false, kick: false };
    this.tw = fresh(); this.yt = fresh(); this.ki = fresh();
    this.next = { twitch: 0, youtube: 0, kick: 0 };
    this.creds = { twitch: null, youtube: null };
    if (mode !== 'live') return;
    const ids = this.d.ids();
    if (this.on.twitch) {
      if (!ids.twitch || !LOGIN.test(ids.twitch)) this.tw.why = 'no Twitch channel in station.json (twitch.channel)';
      else {
        const raw = this.d.secret(VIEWER_SERVICES.twitch), i = raw ? raw.indexOf(':') : -1;
        if (raw && i >= 1) this.creds.twitch = { id: raw.slice(0, i).trim(), token: raw.slice(i + 1).trim().replace(new RegExp('^oauth:', 'i'), '') };
        // else: public GraphQL fallback — no Keychain item required
      }
    }
    if (this.on.youtube) {
      const key = this.d.secret(VIEWER_SERVICES.youtube);
      if (!key) this.yt.why = `no YouTube API key in the Keychain (${VIEWER_SERVICES.youtube})`;
      else if (!ids.youtube) this.yt.why = 'no video id in station.json (chat.youtube.videoId)';
      else this.creds.youtube = key;
    }
    if (this.on.kick) {
      if (!ids.kick || !SLUG.test(ids.kick)) this.ki.why = 'no Kick channel in station.json (kick.channel)';
    }
  }
  private secrets = () => [this.creds.twitch?.id ?? null, this.creds.twitch?.token ?? null, this.creds.youtube];
  private err(e: unknown) { return redact(e instanceof Error ? e.message : String(e), this.secrets()).replace(/key=[^&\s]+/g, 'key=****'); }

  private async readTwitch() {
    const login = this.d.ids().twitch;
    if (!login || !LOGIN.test(login)) return;
    this.busy.twitch = true;
    try {
      if (this.creds.twitch) await this.readTwitchHelix(login, this.creds.twitch);
      else await this.readTwitchPublic(login);
    } catch (e) { this.tw = { ...this.tw, why: this.err(e) }; } finally { this.busy.twitch = false; }
  }

  private async readTwitchHelix(login: string, c: { id: string; token: string }) {
    const r = await (this.d.fetch ?? fetch)(`https://api.twitch.tv/helix/streams?user_login=${encodeURIComponent(login)}`, { headers: { 'Client-Id': c.id, Authorization: `Bearer ${c.token}` } });
    if (!r.ok) throw new Error(`Twitch answered ${r.status}${r.status === 401 ? ' (the app token has expired or is wrong)' : ''}`);
    const j = (await r.json()) as { data?: { viewer_count?: number }[] };
    const n = j.data?.[0]?.viewer_count;
    this.tw = { n: typeof n === 'number' ? n : null, at: this.now(), why: typeof n === 'number' ? null : 'not live on Twitch yet' };
  }

  private async readTwitchPublic(login: string) {
    const r = await (this.d.fetch ?? fetch)('https://gql.twitch.tv/gql', {
      method: 'POST',
      headers: { 'Client-Id': TWITCH_WEB_CLIENT_ID, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: `query{user(login:"${login}"){stream{viewersCount}}}` }),
    });
    if (!r.ok) throw new Error(`Twitch answered ${r.status}`);
    const j = (await r.json()) as { data?: { user?: { stream?: { viewersCount?: number } | null } | null }; errors?: unknown };
    if (j.errors) throw new Error('Twitch GraphQL rejected the query');
    const n = j.data?.user?.stream?.viewersCount;
    this.tw = { n: typeof n === 'number' ? n : null, at: this.now(), why: typeof n === 'number' ? null : (j.data?.user ? 'not live on Twitch yet' : 'no such Twitch channel') };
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

  private async readKick() {
    const slug = this.d.ids().kick;
    if (!slug || !SLUG.test(slug)) return;
    this.busy.kick = true;
    try {
      const r = await (this.d.fetch ?? fetch)(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'ozo-station/1.0' },
      });
      if (!r.ok) throw new Error(`Kick answered ${r.status}`);
      const j = (await r.json()) as { livestream?: { viewer_count?: number } | null };
      const n = j.livestream?.viewer_count;
      this.ki = { n: typeof n === 'number' ? n : null, at: this.now(), why: typeof n === 'number' ? null : 'not live on Kick yet' };
    } catch (e) { this.ki = { ...this.ki, why: this.err(e) }; } finally { this.busy.kick = false; }
  }

  view(): ViewerView {
    const day = pacificDay(this.now()), used = day === this.quota.day ? this.quota.used : 0;
    const parts = [this.tw.n, this.yt.n, this.ki.n].filter((n): n is number => n !== null);
    const total = this.mode === 'live' && parts.length ? parts.reduce((a, b) => a + b, 0) : null;
    return {
      total,
      sim: false,
      twitch: { ...this.tw },
      youtube: { ...this.yt, quota: { day, used, budget: YT_DAILY } },
      kick: { ...this.ki },
    };
  }
}
