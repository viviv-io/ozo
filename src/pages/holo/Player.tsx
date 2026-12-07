// Player: Holo's library as a Butterchurn-style playlist, running behind ozo itself (the background is the player, so
// no second WebGL context). It advances on a timer and/or the music and melds each change. While this tab is open the
// player shows behind ozo as a preview; "Use as background" keeps it. H hides every control, and it stays hidden.
import { useEffect, useReducer, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { EmptyState, IconButton, Keycap, NextIcon, PickList, PillButton, PreviousIcon, PrimaryButton, ScrollArea, SearchField, Select, Slider, StarIcon, TextButton, Toggle } from 'maia-ui';
import { MORPH_MODES, creditLine, get, list, type Advance, type BlendMode, type Look } from 'holo-arsenal';
import { toast } from '../../api';
import { navigate, replaceRoute } from '../../router';
import { arsenal, holoSource, plainText, prefs, previewHoloSource, savedSource, setHoloSource, sourceLabel, subscribeArsenal, subscribeSource } from '../../ui/arsenal';
import { HoloCapture } from '../../../modules/capture/HoloCapture';
import { LicenceBadge } from './Library';

const typing = (e: KeyboardEvent) => { const t = e.target as HTMLElement | null; return Boolean(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))); };

export function Player({ start, qs }: { start: string | null; qs: URLSearchParams }) {
  const a = useSyncExternalStore(subscribeArsenal, arsenal);
  const source = useSyncExternalStore(subscribeSource, holoSource);
  const [, bump] = useReducer((x: number) => x + 1, 0);
  const [hidden, setHidden] = useState<boolean>(() => !prefs.get('panel', true));
  const [q, setQ] = useState('');

  // preview the player behind ozo while this tab is open (unless it is already the background)
  useEffect(() => {
    if (start) prefs.set('last', start);
    if (savedSource().kind !== 'player') previewHoloSource({ kind: 'player' });
    return () => previewHoloSource(null);
  }, []);
  useEffect(() => { if (a && start && a.seq.current !== start && get(start)) a.seq.go(start, 'picked', a.stage.bus.features); }, [a, start]);
  useEffect(() => a?.subscribe(bump), [a]);
  // #/holo/player?fav=1 (or 0) sets the favourites-only playlist; toggling it rewrites the address, no new history entry
  const favQ = qs.get('fav');
  useEffect(() => { if (a && favQ !== null && a.seq.opts.favouritesOnly !== (favQ === '1')) { a.seq.opts.favouritesOnly = favQ === '1'; a.save(); } }, [a, favQ]);
  useEffect(() => { const t = setInterval(bump, 1000); return () => clearInterval(t); }, []);

  // H hides the controls; the choice is remembered (same setting as the arsenal's player)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toLowerCase() === 'h') { e.preventDefault(); setHidden((h) => !h); }
      else if (e.key === 'ArrowRight' && a) a.seq.next('next', a.stage.bus.features);
      else if (e.key === 'ArrowLeft' && a) a.seq.prev(a.stage.bus.features);
    };
    addEventListener('keydown', k); return () => removeEventListener('keydown', k);
  }, [a]);
  useEffect(() => { prefs.set('panel', !hidden); document.body.classList.toggle('holo-immersive', hidden); return () => document.body.classList.remove('holo-immersive'); }, [hidden]);

  const showBack = hidden && createPortal(<PillButton className="holo-show" onClick={() => setHidden(false)}>Show controls <Keycap>H</Keycap></PillButton>, document.body);
  if (!a) return <>{showBack}<EmptyState compact>Starting the player behind ozo…</EmptyState></>;

  const seq = a.seq, stage = a.stage, f = stage.bus.features;
  const id = seq.current, def = id ? get(id) : null;
  const opts = seq.opts, look = stage.look;
  const setOpt = <K extends keyof typeof opts>(k: K, v: (typeof opts)[K]) => { seq.opts[k] = v; a.save(); };
  const setLook = (l: Partial<Look>) => { stage.setLook(l); a.save(); };
  const isBg = savedSource().kind === 'player';
  const setFav = (on: boolean) => { setOpt('favouritesOnly', on); if (!start) replaceRoute(`/holo/player${on ? '?fav=1' : ''}`); if (on && !prefs.favourites.size) toast('No favourites yet: playing everything'); };
  const needle = q.trim().toLowerCase();
  const browse = list().filter((d) => !needle || `${d.name} ${d.id} ${d.family} ${d.tags.join(' ')}`.toLowerCase().includes(needle));
  const star = () => { if (!id) return; const on = prefs.toggleFavourite(id); bump(); toast(on ? `★ ${def?.name}` : `Unstarred ${def?.name}`); };
  const skip = () => { if (!id) return; prefs.toggleHidden(id, true); toast(`Skipping ${def?.name} from now on`); seq.next('skipped', f); };
  const full = () => { setHidden(true); document.documentElement.requestFullscreen?.().catch(() => {}); };

  return (
    <section aria-label="Player" className="holo-stack">
      {showBack}
      <div className="card holo-now">
        <div className="holo-now-head">
          <div>
            <div className="holo-note">Now showing{source.kind === 'player' && !isBg ? ' (preview: behind ozo while this tab is open)' : ''}</div>
            <h2>{def?.name ?? '…'}</h2>
            {def && <div className="holo-line"><LicenceBadge def={def} /><span className="holo-credit">{plainText(creditLine(def))}</span></div>}
          </div>
          <div className="holo-line">
            <IconButton onClick={() => seq.prev(f)} aria-label="Previous look"><PreviousIcon size={14} /></IconButton>
            <IconButton onClick={() => seq.next('next', f)} aria-label="Next look"><NextIcon size={14} /></IconButton>
            <IconButton onClick={star} pressed={Boolean(id && prefs.isFavourite(id))} aria-label="Favourite this look"><StarIcon filled={Boolean(id && prefs.isFavourite(id))} /></IconButton>
            <PillButton onClick={skip} title="Leave it out of the playlist">Skip it</PillButton>
          </div>
        </div>
        <div className="holo-line">
          <PrimaryButton disabled={isBg} onClick={() => { setHoloSource({ kind: 'player' }); toast('The player is the background now'); }}>{isBg ? 'The player is the background' : 'Use as background'}</PrimaryButton>
          <PillButton onClick={() => setHidden(true)}>Hide controls <Keycap>H</Keycap></PillButton>
          <PillButton onClick={full}>Full screen</PillButton>
          <span className="holo-note">Background: {sourceLabel(savedSource())}</span>
        </div>
      </div>

      <div className="holo-cols">
        <div className="card">
          <h3>Playlist</h3>
          <Select label="Moves on" value={opts.advance} onChange={(v: Advance) => setOpt('advance', v)}
            options={[{ value: 'both', label: 'Timer and music' }, { value: 'timer', label: 'Timer' }, { value: 'music', label: 'Music (sections, drops, bars)' }, { value: 'off', label: 'Never (pick by hand)' }] as { value: Advance; label: string }[]} />
          <Toggle label={`Favourites only (${prefs.favourites.size})`} checked={opts.favouritesOnly} onChange={setFav} />
          <Toggle label="Shuffle" checked={opts.shuffle} onChange={(v) => setOpt('shuffle', v)} />
          <Slider label="Timer" value={opts.seconds} min={10} max={180} step={5} display={`${opts.seconds} s`} onChange={(v) => setOpt('seconds', v)} />
          <Slider label="Music: at most every" value={opts.bars} min={8} max={64} step={4} display={`${opts.bars} bars`} onChange={(v) => setOpt('bars', v)} />
          <Slider label="Meld over" value={opts.meldBars} min={1} max={16} step={1} display={`${opts.meldBars} bar${opts.meldBars > 1 ? 's' : ''}`} onChange={(v) => setOpt('meldBars', v)} />
          <Select label="Meld style" value={opts.meldMode ?? 'auto'} onChange={(v: string) => setOpt('meldMode', v === 'auto' ? null : (v as BlendMode))}
            options={[{ value: 'auto', label: 'Suits the section' }, ...MORPH_MODES.map((m) => ({ value: m as string, label: m as string }))]} />
        </div>
        <div className="card">
          <h3>Look</h3>
          <Slider label="Intensity" value={look.intensity} min={0} max={1.5} step={0.01} display={look.intensity.toFixed(2)} onChange={(v) => setLook({ intensity: v })} />
          <Slider label="Speed" value={look.speed} min={0.1} max={3} step={0.05} display={`${look.speed.toFixed(2)}×`} onChange={(v) => setLook({ speed: v })} />
          <Slider label="Hue" value={look.hue} min={-0.5} max={0.5} step={0.01} display={look.hue.toFixed(2)} onChange={(v) => setLook({ hue: v })} />
          <Slider label="Reactivity" value={look.reactivity} min={0} max={2} step={0.05} display={look.reactivity.toFixed(2)} onChange={(v) => setLook({ reactivity: v })} />
          <Slider label="Calm (caps flashes)" value={f.calm} min={0} max={1} step={0.05} display={f.calm.toFixed(2)} onChange={(v) => { stage.setCalm(v); prefs.set('calm', v); bump(); }} />
          <Toggle label="Watermark" description="viviv mark on original looks, credit line on imported ones" checked={look.watermark} onChange={(v) => setLook({ watermark: v })} />
        </div>
        <div className="card holo-browse">
          <h3>Looks</h3>
          <SearchField value={q} onChange={setQ} placeholder="Find a look" label="Find a look" />
          <ScrollArea label="Looks" maxHeight={420} focusable={false}>
            <PickList label="Looks" value={id ?? undefined} empty="No look matches." onPick={(x) => navigate(`/holo/look/${encodeURIComponent(x)}`)}
              items={browse.map((d) => ({
                id: d.id,
                label: d.name,
                icon: prefs.isFavourite(d.id) ? <StarIcon filled /> : undefined,
                meta: prefs.isHidden(d.id) ? <TextButton size="sm" onClick={(e) => { e.stopPropagation(); prefs.toggleHidden(d.id, false); bump(); }}>skipped · put back</TextButton> : undefined,
              }))} />
          </ScrollArea>
        </div>
      </div>
      <HoloCapture look={def?.name} />
      <footer className="holo-foot">{stage.stats.fps} fps · {stage.stats.frameMs.toFixed(1)} ms a frame · {stage.stats.width}×{stage.stats.height} · {stage.stats.instances} live</footer>
    </section>
  );
}
