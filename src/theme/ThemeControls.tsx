// ozo's theme controls, all maia-ui: the Setup card (global theme, engine overrides, cable prefs, import, credits) and
// EngineTheme, which an engine page or Playground module wraps itself in to take its own scheme.
import { useState, type ReactNode } from 'react';
import {
  Collapsible, PillButton, ThemeImporter, ThemePicker, ThemeScope, TryBar, useReducedMotion, useThemePrefs, WirePrefsPanel, setThemeChoice,
} from 'maia-ui';
import { globalTheme, previewGlobal, registry, store, themeFor } from './index';

/** Setup → Theme. Hover previews on the whole app; Enter or click keeps it. */
export function ThemeSetupCard() {
  const [prefs, setPrefs] = useThemePrefs(store);
  const reduced = useReducedMotion();
  const themes = registry.list();
  const engines = Object.entries(prefs.engines);
  return (
    <div className="card stack">
      <h3>Theme</h3>
      <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>
        One scheme for all of ozo. Each synth page and Playground module can take its own from its page. Kept on this machine only.
      </p>
      <ThemePicker label="ozo theme" themes={themes} value={prefs.global || 'viviv-dark'} onPreview={previewGlobal}
        onChange={(id) => setPrefs(setThemeChoice(prefs, 'global', id === 'viviv-dark' ? '' : id))} />
      {engines.length ? (
        <Collapsible title="Engine themes" meta={`${engines.length} set`}>
          <ul className="stack" style={{ margin: 0, paddingLeft: 0, listStyle: 'none' }}>
            {engines.map(([engine, id]) => (
              <li key={engine} className="row">
                <span>{engine}: {registry.get(id)?.name ?? `${id} (not installed)`}</span>
                <PillButton size="sm" onClick={() => setPrefs(setThemeChoice(prefs, { engine }, null))}>Use global</PillButton>
              </li>
            ))}
          </ul>
        </Collapsible>
      ) : null}
      <Collapsible title="Patch cables" meta={prefs.wires.pack}>
        <WirePrefsPanel prefs={prefs.wires} theme={globalTheme()} reducedMotion={reduced} onChange={(wires) => setPrefs({ ...prefs, wires })} />
      </Collapsible>
      <Collapsible title="Import a scheme" meta="VS Code, base16, terminal">
        <ThemeImporter onImport={(spec) => {
          const id = spec.id.startsWith('custom-') ? spec.id : `custom-${spec.id}`;
          setPrefs({ ...prefs, custom: [...prefs.custom.filter((s) => s.id !== id), { ...spec, id }] });
        }} />
      </Collapsible>
    </div>
  );
}

/** Wrap an engine page (or a Playground module) in this: it takes the engine's own scheme if one is set, else the
 *  global one, and `picker` adds a "Theme" collapsible to choose it. */
export function EngineTheme({ engine, label, picker = true, children }: { engine: string; label?: string; picker?: boolean; children: ReactNode }) {
  const [prefs, setPrefs] = useThemePrefs(store);
  const [hover, setHover] = useState<string | null>(null);
  // A click on a scheme tries it (the picker closes and a small bar floats); Use This keeps it, Cancel drops it.
  const [pending, setPending] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const { theme } = themeFor(engine);
  const global = themeFor().theme;
  const trying = hover ?? pending;
  const tried = trying === null ? null : trying === '' ? global : registry.get(trying) ?? null;
  const shown = tried ?? theme;
  const keep = () => { if (pending !== null) setPrefs(setThemeChoice(prefs, { engine }, pending || null)); setPending(null); };
  return (
    <ThemeScope theme={prefs.engines[engine] || tried ? shown : undefined} className="engine-theme">
      {picker ? (
        <Collapsible title="Theme" meta={prefs.engines[engine] ? theme.name : `global (${global.name})`} open={open} onOpenChange={setOpen} closeOnOutside>
          <ThemePicker compact credits={false} label={`${label ?? engine} theme`} themes={registry.list()} value={pending ?? prefs.engines[engine] ?? ''}
            inherit={{ label: `Use global (${global.name})`, theme: global }} onPreview={setHover}
            onChange={(id) => { setPending(id); setHover(null); setOpen(false); }} />
        </Collapsible>
      ) : null}
      {children}
      {picker ? (
        <TryBar trying={pending === null ? null : pending === '' ? `global (${global.name})` : registry.get(pending)?.name ?? pending}
          label={`${label ?? engine} theme`} onUse={keep} onCancel={() => setPending(null)} />
      ) : null}
    </ThemeScope>
  );
}
