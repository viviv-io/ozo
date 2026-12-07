# Bass presets

29 bass presets across five ozo engines (wubuw 14, ziriz 5, polop 4, wawaw 4, tabat 2), plus 3 bass filters in rezer,
made 6 Dec 2026 from the owner's own Live sets and his Sub 37 takes. Nobody has listened to them yet.

- Each engine keeps its own in `<engine>/bass.ts`, appended to its `PRESETS` in `params.ts`. Every one is tagged
  `['bass', family]` and has a `why`, a `from` (the set and track or the take and moment it came from), optionally a
  `target` (what the source measured) and a `chain` (a kerek rack to put after it).
- Families: sub, reese, growl, acid, fm grit, pluck, 808, drop (`types.ts`).
- `index.ts`: `BASS_BY_INSTRUMENT`, `bassPresetNames(id)` (new first, then the engines' earlier bass presets),
  `bassFamily(id, name)` and `bassByFamily()`, for a Bass group in any picker.
- Checks: `bun modules/synths/bass/check.ts` renders wubuw, ziriz and polop offline through their DSP and chain;
  `bun modules/synths/bass/check-browser.ts` plays wawaw and tabat in headless Brave (dev server on 5847). Both fail on
  a silent or clipping preset. `bun test modules/synths/bass` checks tags, ranges, chains and the resonance limit.
  Scripts: `Tools/als_bass.py` (bass tracks in his sets) and `Tools/sub37_measure.py` (his takes, weighted by
  `Staging/taste.csv`).
