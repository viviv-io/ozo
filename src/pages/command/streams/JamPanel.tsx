// Jam on air in the stream cockpit (8 Dec 2026, the owner: "plug my midi controller in and have the keyboard pop pop up
// ... so I can jam with the stream when I'm here, add an overlay of that key thing to the video overlay"). useJam: while
// the cockpit is open it opens kekek on each controller plug-in (modules/kekek/autoOpen.ts), attaches the relay kekek
// plays through (modules/kekek/airTx.ts) aimed at every running stream, marks the stream's key on kekek, and takes the
// stream off air when the controller goes, the tab closes or the cockpit leaves. JamSection: the switches beside it.
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { PillButton, Toggle } from 'maia-ui';
import { MidiChip } from '../../../../modules/keys/MidiChip';
import { useMidiSnapshot } from '../../../../modules/keys/useMidiInput';
import { heardInputs } from '../../../../modules/keys/midiSettings';
import { JamSender, jamRelay } from '../../../../modules/kekek/airTx';
import { startKekekAutoOpen } from '../../../../modules/kekek/autoOpen';
import { kekekOpenSetting } from '../../../../modules/kekek/openSetting';
import { KEKEK_ID } from '../../../../modules/kekek/pop';
import { nowKey } from '../../../../modules/kekek/nowKey';
import { JAM_DEFAULT_OPTS, type JamOpts } from '../../../../station-virtual/core/jam';
import { ozoDock } from '../../../../modules/dock/ozo';
import { CockpitSection } from './Section';
import type { Row } from './model';

const PREFS = 'ozo.kekek.air';
const readPrefs = (): { opts: JamOpts; show: boolean } => {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? 'null') as { opts?: Partial<JamOpts>; show?: boolean } | null;
    return { opts: { ...JAM_DEFAULT_OPTS, ...(p?.opts ?? {}) }, show: p?.show === true };
  } catch { return { opts: { ...JAM_DEFAULT_OPTS }, show: false }; }
};

/** The cockpit's jam relay, live while the page is open. Off air every time the page opens. */
export function useJam(rows: readonly Row[] | undefined): JamSender {
  const ids = useRef<string[]>([]);
  ids.current = (rows ?? []).filter((r) => r.status && r.status.state !== 'stopped').map((r) => r.spec.id);
  const sender = useMemo(() => {
    const s = new JamSender({
      post: async (path, body, keepalive) => {
        try { const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: !!keepalive }); return r.ok; } catch { return false; }
      },
      targets: () => ids.current,
      now: () => performance.timeOrigin + performance.now(),
      // a frame at most; a hidden window has no frames, so a short timer stands in
      frame: (cb) => { if (typeof document !== 'undefined' && document.hidden) setTimeout(cb, 16); else requestAnimationFrame(() => cb()); },
    });
    const p = readPrefs();
    // Prefer hear=local on a fresh cockpit; keep explicit 'stream' or 'bus' (program-bus monitor).
    s.opts = { ...p.opts, hear: p.opts.hear === 'stream' || p.opts.hear === 'bus' ? p.opts.hear : 'local' };
    s.show = p.show;
    return s;
  }, []);
  useEffect(() => {
    const detach = jamRelay.attach(sender);
    sender.syncLocalVoice(); // pill + jamSound mute match saved hear as soon as the relay attaches
    const save = sender.subscribe(() => { try { localStorage.setItem(PREFS, JSON.stringify({ opts: sender.opts, show: sender.show })); } catch { /* private mode */ } });
    const beat = setInterval(() => sender.beat(), 100);
    const bye = () => sender.closing();
    addEventListener('pagehide', bye);
    const auto = startKekekAutoOpen();
    return () => { auto(); removeEventListener('pagehide', bye); clearInterval(beat); save(); detach(); };
  }, [sender]);
  // the controller went (unplugged, or no input heard any more): off air, every note released
  const snap = useMidiSnapshot();
  const heard = heardInputs(snap.settings, snap.devices).length;
  const had = useRef(heard);
  useEffect(() => { if (had.current > 0 && heard === 0 && sender.armed) sender.arm(false); had.current = heard; }, [heard, sender]);
  // kekek marks the key the stream plays (its page reports it)
  const key = (rows ?? []).find((r) => r.status?.key)?.status?.key ?? null;
  useEffect(() => { nowKey.publish('fm', key); }, [key]);
  useEffect(() => () => nowKey.publish('fm', null), []);
  return sender;
}

export function useSender(s: JamSender) { useSyncExternalStore(s.subscribe, s.version, s.version); return s; }

/** The cockpit's Jam section: open kekek, On air and Panic (the same as kekek's), the keys overlay, auto-open. */
export function JamSection({ sender, running }: { sender: JamSender; running: number }) {
  const s = useSender(sender);
  const autoOpen = useSyncExternalStore(kekekOpenSetting.subscribe, kekekOpenSetting.get, kekekOpenSetting.get);
  const snap = useMidiSnapshot();
  const deck = ozoDock();
  useSyncExternalStore(deck.subscribe, deck.get, deck.get);
  const open = deck.item(KEKEK_ID).open;
  const meta = s.armed ? `ON AIR · ${running} stream${running === 1 ? '' : 's'}${s.show ? ' · keys overlay' : ''}` : `off air${s.show ? ' · keys overlay ready' : ''}`;
  return (
    <CockpitSection id="jam" title="Jam" meta={meta} defaultOpen>
      <div className="ck-jam">
        <div className="ck-pops-row">
          <MidiChip scope="kekek" scopeName="kekek" />
          <PillButton size="sm" pressed={open} onClick={() => deck.toggle(KEKEK_ID)}>{open ? 'Close kekek' : 'Open kekek'}</PillButton>
        </div>
        <div className="ck-jam-air" data-on={s.armed ? 'true' : 'false'}>
          <Toggle label={s.armed ? 'On air' : 'Off air'} description={running ? `Your notes play in the stream's mix through the kekek strip (${running} running).` : 'No stream is running: nothing to play on.'}
            checked={s.armed} onChange={(on) => s.arm(on)} />
          <PillButton size="sm" onClick={() => s.panic()} title="All notes off on the stream, now">Panic</PillButton>
        </div>
        <Toggle label="Keys on stream" description="The Control spotlight: the keys you play, the scale and the chord, on the stream's picture while you jam, gone ~3 s after your last note. Never over Now playing or LIVE. Same switch as Mixer and kekek."
          checked={s.show} onChange={(on) => s.setShow(on)} />
        <Toggle label="Open kekek when a controller connects" description="Plug in a MIDI keyboard while the cockpit is open and kekek opens by itself. It never takes the page's keys."
          checked={autoOpen} onChange={(on) => kekekOpenSetting.set(on)} />
        {snap.state === 'unsupported' && <p className="dim ck-note">This window can't hear MIDI: Starfield's WebView (WebKit) has no Web MIDI. Open the cockpit in Chrome or Brave for now.</p>}
        {snap.state !== 'unsupported' && !snap.settings.on && <p className="dim ck-note">MIDI is off: press the MIDI chip to turn it on.</p>}
        {s.armed && s.reach.of > 0 && s.reach.ok < s.reach.of && <p className="dim ck-note" role="status">{s.reach.of - s.reach.ok} of {s.reach.of} streams didn't take the last notes (page not connected yet).</p>}
      </div>
    </CockpitSection>
  );
}
