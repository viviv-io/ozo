// Starfield dashboard as a capture *region* on the stream canvas (not OS screen capture).
// Privacy: the live station path never uses avfoundation / getDisplayMedia; this draws a fixed
// title-safe panel into the same 1920×1080 canvas the virtual station already encodes.
// Content is stream-safe only: ids, platform names, mode/state, viewer totals — never keys, RTMP
// URLs, Keychain commands, or Studio control deep-links.
export const CAPTURE_STARFIELD_DASHBOARD = 'starfield-dashboard' as const;
export type CaptureSource = typeof CAPTURE_STARFIELD_DASHBOARD;

/** Fixed region (1080p pixels). Right rail inside title-safe margins — not the full frame. */
export const DASHBOARD_REGION = { x: 1248, y: 72, w: 576, h: 936 } as const;

export interface DashboardCaptureRow {
  id: string;
  /** Platform names only (twitch / youtube / kick), never ingest URLs. */
  platforms: string[];
  mode: string | null;
  state: string | null;
}
export interface DashboardCaptureView {
  title: string;
  rows: DashboardCaptureRow[];
  viewers: { total: number | null; twitch: number | null; kick: number | null; youtube: number | null };
  at: number;
}

export function parseCapture(raw: string | null | undefined): CaptureSource | null {
  return raw === CAPTURE_STARFIELD_DASHBOARD ? CAPTURE_STARFIELD_DASHBOARD : null;
}

/** Build a panel view from /api/streams + /api/broadcast/status — strips anything that could carry a key. */
export function dashboardCaptureView(input: {
  rows?: { spec?: { id?: string; dest?: string; also?: { dest?: string }[] }; status?: { mode?: string; state?: string } | null }[];
  viewers?: { total?: number | null; sim?: boolean; twitch?: { n?: number | null }; kick?: { n?: number | null }; youtube?: { n?: number | null } } | null;
  now?: number;
}): DashboardCaptureView {
  const rows: DashboardCaptureRow[] = [];
  for (const r of input.rows ?? []) {
    const id = typeof r.spec?.id === 'string' ? r.spec.id : '';
    if (!id || !/^[a-z0-9-]{1,24}$/.test(id)) continue;
    const plats: string[] = [];
    const dest = r.spec?.dest;
    if (dest === 'twitch' || dest === 'youtube' || dest === 'kick') plats.push(dest);
    for (const a of r.spec?.also ?? []) {
      if ((a.dest === 'twitch' || a.dest === 'youtube' || a.dest === 'kick') && !plats.includes(a.dest)) plats.push(a.dest);
    }
    const st = r.status;
    rows.push({
      id,
      platforms: plats,
      mode: st?.mode === 'live' || st?.mode === 'test' ? st.mode : null,
      state: typeof st?.state === 'string' ? st.state.slice(0, 24) : null,
    });
  }
  const v = input.viewers;
  const sim = v?.sim === true;
  return {
    title: 'Starfield dashboard',
    rows,
    viewers: {
      total: sim || v?.total == null ? null : v.total,
      twitch: sim || v?.twitch?.n == null ? null : v.twitch.n,
      kick: sim || v?.kick?.n == null ? null : v.kick.n,
      youtube: sim || v?.youtube?.n == null ? null : v.youtube.n,
    },
    at: input.now ?? Date.now(),
  };
}

type G = CanvasRenderingContext2D;
const PAD = 20;

/** Draw the region panel. Call after Holo/folof, before or with overlays — stays inside DASHBOARD_REGION. */
export function drawDashboardCapture(g: G, view: DashboardCaptureView, region = DASHBOARD_REGION): void {
  const { x, y, w, h } = region;
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.fillStyle = 'rgba(5, 6, 10, 0.88)';
  g.fillRect(x, y, w, h);
  g.strokeStyle = 'rgba(124, 243, 255, 0.35)';
  g.lineWidth = 2;
  g.strokeRect(x + 1, y + 1, w - 2, h - 2);

  let cy = y + PAD + 8;
  g.fillStyle = '#7cf3ff';
  g.font = '700 28px ui-sans-serif, system-ui, sans-serif';
  g.fillText(view.title, x + PAD, cy);
  cy += 36;
  g.fillStyle = 'rgba(255,255,255,0.45)';
  g.font = '500 16px ui-sans-serif, system-ui, sans-serif';
  g.fillText('capture region · platforms only', x + PAD, cy);
  cy += 40;

  g.fillStyle = 'rgba(255,255,255,0.7)';
  g.font = '600 18px ui-sans-serif, system-ui, sans-serif';
  g.fillText('Viewers', x + PAD, cy);
  cy += 28;
  g.fillStyle = '#f4f6fb';
  g.font = '700 36px ui-sans-serif, system-ui, sans-serif';
  g.fillText(view.viewers.total == null ? '—' : String(view.viewers.total), x + PAD, cy);
  cy += 28;
  g.font = '500 16px ui-monospace, Menlo, monospace';
  g.fillStyle = 'rgba(255,255,255,0.55)';
  const bits = [
    `tw ${view.viewers.twitch ?? '—'}`,
    `kick ${view.viewers.kick ?? '—'}`,
    `yt ${view.viewers.youtube ?? '—'}`,
  ];
  g.fillText(bits.join(' · '), x + PAD, cy);
  cy += 44;

  g.fillStyle = 'rgba(255,255,255,0.7)';
  g.font = '600 18px ui-sans-serif, system-ui, sans-serif';
  g.fillText('Streams', x + PAD, cy);
  cy += 32;

  if (!view.rows.length) {
    g.fillStyle = 'rgba(255,255,255,0.4)';
    g.font = '500 16px ui-sans-serif, system-ui, sans-serif';
    g.fillText('No stream rows', x + PAD, cy);
  } else {
    for (const row of view.rows) {
      if (cy > y + h - 48) break;
      g.fillStyle = '#f4f6fb';
      g.font = '700 22px ui-sans-serif, system-ui, sans-serif';
      g.fillText(row.id, x + PAD, cy);
      cy += 26;
      g.fillStyle = 'rgba(255,255,255,0.55)';
      g.font = '500 15px ui-monospace, Menlo, monospace';
      const line = `${row.platforms.join(' + ') || '—'} · ${row.mode ?? 'off'}${row.state ? ` · ${row.state}` : ''}`;
      g.fillText(line.slice(0, 48), x + PAD, cy);
      cy += 36;
    }
  }
  g.restore();
}
