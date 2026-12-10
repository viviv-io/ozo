// Streams Session strip — primary instrument surface:
// MixGraph (source→bus→return→master+limiter) + bus:cue role + MIDI pipe + generative engines.
import { useEffect, useState } from 'react';
import { Badge, PillButton, PrimaryButton, Toggle } from 'maia-ui';
import { createStreamSession, type StreamSession } from '../../../../modules/streams/session/session';
import type { SequencerState } from '../../../../modules/streams/session/seq/sequencer';
import { BackupListenControls } from './BackupListenControls';
import './streams.css';

type Phase = 'loading' | 'suspended' | 'ready' | 'error';

/** Primary instrument surface for Streams / cockpit. */
export function SessionStrip({ compact = false }: { compact?: boolean }) {
  const [session, setSession] = useState<StreamSession | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [err, setErr] = useState<string | null>(null);
  const [seq, setSeq] = useState<SequencerState>({ playing: false, step: 0, bpm: 120, bars: 1 });
  const [, bump] = useState(0);
  const refresh = () => bump((n) => n + 1);

  useEffect(() => {
    let cancelled = false;
    let live: StreamSession | null = null;
    setPhase('loading');
    setErr(null);
    void (async () => {
      try {
        const s = await createStreamSession();
        if (cancelled) {
          s.dispose();
          return;
        }
        live = s;
        s.sequencer.onChange = setSeq;
        setSession(s);
        setPhase(s.ctx.state === 'running' ? 'ready' : 'suspended');
      } catch (e) {
        if (!cancelled) {
          setErr(e instanceof Error ? e.message : String(e));
          setPhase('error');
        }
      }
    })();
    return () => {
      cancelled = true;
      live?.dispose();
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    const resume = () => {
      void session.resume().then(() => {
        setPhase(session.ctx.state === 'running' ? 'ready' : 'suspended');
      });
    };
    window.addEventListener('pointerdown', resume);
    const t = window.setInterval(() => {
      if (session.ctx.state === 'running') setPhase('ready');
      else if (session.ctx.state === 'suspended') setPhase('suspended');
    }, 400);
    return () => {
      window.removeEventListener('pointerdown', resume);
      window.clearInterval(t);
    };
  }, [session]);

  if (phase === 'error') {
    return (
      <section className="sess" aria-label="Session strip">
        <header className="sess-head"><b>Session</b><Badge tone="error">error</Badge></header>
        <p className="dim">{err}</p>
      </section>
    );
  }

  if (!session) {
    return (
      <section className="sess" aria-label="Session strip">
        <header className="sess-head"><b>Session</b><span className="dim">booting MixGraph + MIDI pipe…</span></header>
      </section>
    );
  }

  const { graph } = session;
  const cueBus = graph.buses.get('bus:cue');

  return (
    <section className="sess" data-compact={compact || undefined} aria-label="Session strip">
      <header className="sess-head">
        <b>Session</b>
        <Badge tone={phase === 'ready' ? 'ours' : phase === 'suspended' ? 'warn' : 'neutral'} dot>
          {phase}
        </Badge>
        <span className="dim">source → bus → master · cue=bus(role) · MIDI pipe</span>
        <PillButton
          size="sm"
          pressed={seq.playing}
          onClick={() => {
            void session.resume().then(() => {
              if (seq.playing) session.sequencer.stop();
              else session.sequencer.play();
            });
          }}
        >
          {seq.playing ? 'Stop' : 'Play track'}
        </PillButton>
        <span className="dim">step {seq.step + 1}/16 · {seq.bpm} bpm</span>
        <Toggle
          label="Cue listen"
          description="Parallel bus:cue → cue device (not a 5th track type)"
          checked={graph.cue.enabled}
          onChange={(on) => { graph.setCueEnabled(on); refresh(); }}
        />
        <BackupListenControls compact={compact} />
        {phase === 'suspended' && (
          <PrimaryButton onClick={() => void session.resume().then(() => setPhase('ready'))}>
            Enable audio
          </PrimaryButton>
        )}
      </header>

      <div className="sess-strips" role="list">
        {[...graph.sources.values()].map((s) => {
          const runtime = session.sources.find((r) => r.def.sourceId === s.id);
          const arm = session.sequencer.trackArms.find((a) => a.sourceId === s.id);
          return (
            <div
              key={s.id}
              className="sess-strip"
              role="listitem"
              data-muted={s.muted || undefined}
              data-solo={s.solo || undefined}
              data-cued={s.cued || undefined}
            >
              <div className="sess-strip-name">{runtime?.def.label ?? s.id}</div>
              <div className="dim sess-strip-id">
                {runtime?.def.engineId ?? s.id.replace('source:', '')}
                {runtime ? ` · ch${runtime.def.midiChannel + 1}` : ''}
              </div>
              <label className="sess-fader">
                Level
                <input type="range" min={0} max={1} step={0.01} value={s.level} onChange={(e) => { graph.setLevel(s.id, Number(e.target.value)); refresh(); }} />
              </label>
              <label className="sess-fader">
                Pan
                <input type="range" min={-1} max={1} step={0.01} value={s.panValue} onChange={(e) => { graph.setPan(s.id, Number(e.target.value)); refresh(); }} />
              </label>
              <label className="sess-fader">
                Send
                <input type="range" min={0} max={1} step={0.01} value={s.sendLevel} onChange={(e) => { graph.setSend(s.id, Number(e.target.value)); refresh(); }} />
              </label>
              <label className="sess-fader">
                Cue
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={s.cueLevel}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    graph.setCue(s.id, v > 0.001, v);
                    refresh();
                  }}
                />
              </label>
              <div className="sess-strip-btns">
                <PillButton size="sm" pressed={s.muted} onClick={() => { graph.setMute(s.id, !s.muted); refresh(); }}>M</PillButton>
                <PillButton size="sm" pressed={s.solo} onClick={() => { graph.setSolo(s.id, !s.solo); refresh(); }}>S</PillButton>
                <PillButton size="sm" pressed={s.cued} onClick={() => { graph.setCue(s.id, !s.cued, s.cueLevel || 0.85); refresh(); }}>C</PillButton>
                <PillButton size="sm" pressed={arm?.armed} onClick={() => { if (arm) session.sequencer.setArmed(s.id, !arm.armed); refresh(); }}>Clip</PillButton>
                <PillButton size="sm" onClick={() => { void session.resume().then(() => session.audition(s.id)); }}>Play</PillButton>
              </div>
              {runtime?.def.preset && <p className="dim sess-preset">{runtime.def.preset}</p>}
            </div>
          );
        })}
      </div>

      {!compact && (
        <div className="sess-buses" role="list" aria-label="Buses returns master cue">
          {[...graph.buses.values()].map((b) => (
            <div key={b.id} className="sess-strip sess-bus" role="listitem" data-role={b.role}>
              <div className="sess-strip-name">{b.id.replace('bus:', '')}</div>
              <div className="dim sess-strip-id">
                bus{b.lock ? ' · lock' : ''}{b.role !== 'mix' ? ` · role:${b.role}` : ''}
              </div>
              <label className="sess-fader">
                Level
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={b.role === 'cue' ? graph.cue.level || b.level : b.level}
                  onChange={(e) => {
                    if (b.role === 'cue') graph.setCueDeviceLevel(Number(e.target.value));
                    else graph.setLevel(b.id, Number(e.target.value));
                    refresh();
                  }}
                />
              </label>
            </div>
          ))}
          {[...graph.returns.values()].map((r) => (
            <div key={r.id} className="sess-strip sess-bus" role="listitem">
              <div className="sess-strip-name">{r.id.replace('return:', '')}</div>
              <div className="dim sess-strip-id">return</div>
              <label className="sess-fader">
                Level
                <input type="range" min={0} max={1} step={0.01} value={r.level} onChange={(e) => { graph.setLevel(r.id, Number(e.target.value)); refresh(); }} />
              </label>
            </div>
          ))}
          <div className="sess-strip sess-bus" role="listitem">
            <div className="sess-strip-name">master</div>
            <div className="dim sess-strip-id">limiter on · main</div>
            <label className="sess-fader">
              Level
              <input type="range" min={0} max={1} step={0.01} value={graph.master.level} onChange={(e) => { graph.setLevel('master', Number(e.target.value)); refresh(); }} />
            </label>
          </div>
          {cueBus && (
            <p className="dim sess-cue-note">
              Cue is <code>bus:cue</code> (role=cue) → parallel device — master stays the air path.
              {graph.cue.enabled ? ' Cue listen on.' : ' Cue listen off.'}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
