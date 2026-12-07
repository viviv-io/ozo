// Preferences → Look and feel (7 Dec 2026): panel opacity, corner roundness, theme, control effects and every comfort
// setting in one place. The ⌥⌘M comfort menu at the bottom of the rail stays as the quick version of the same store
// (maia-ui's comfort store, saved per machine), so a change in either shows in both at once.
import { ComfortPanel, EffectsToggle, ExperimentalToggle, PerformanceToggle, Segmented } from 'maia-ui';
import { useSyncExternalStore } from 'react';
import HoloFoilCard from './HoloFoilCard';
import { ThemeSetupCard } from '../theme/ThemeControls';
import { TOP_RAIL_MODES, topRail, type TopRailMode } from '../ui/topRailPrefs';

const MODE_LABEL: Record<TopRailMode, string> = { command: 'On the Command Places', everywhere: 'On Every Page', off: 'Off' };

export default function LookAndFeel() {
  const top = useSyncExternalStore(topRail.subscribe, topRail.get, topRail.get);
  return (
    <div className="prefs-cards">
      <div className="card stack">
        <h3>Panels, corners and comfort</h3>
        <p className="dim prefs-note">Saved on this device. System follows your Mac's settings. The same settings are one click away at the bottom of the rail (⌥⌘M).</p>
        <ComfortPanel corners />
      </div>
      <div className="card stack">
        <h3>Motion and effects</h3>
        <EffectsToggle label="Control effects" />
        <p className="dim prefs-note">The soft glow and motes on sliders, dials and progress bars. Reduce motion, Calm visuals or Performance mode turn them off whatever this says.</p>
        <div className="prefs-inline"><PerformanceToggle shortcut={null} /><span className="dim prefs-note">Performance mode (⌥⌘P): no decorative motion, shaders, halos or glows, and meters at a low frame rate. Colour and contrast stay as they are.</span></div>
        <ExperimentalToggle />
      </div>
      <div className="card stack">
        <h3>Top rail</h3>
        <Segmented label="Top rail" value={top} onChange={topRail.set} options={TOP_RAIL_MODES.map((value) => ({ value, label: MODE_LABEL[value] }))} />
        <p className="dim prefs-note">Floating tabs above the page: the places, then the current place's tabs, one more row for each step deeper. Arrows move inside a row, ⌘1 to ⌘9 open the places (Ctrl in a browser), Escape goes up a level. The left rail stays either way.</p>
      </div>
      <HoloFoilCard />
      <ThemeSetupCard />
    </div>
  );
}
