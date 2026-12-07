// The Timeline's area colours follow the global theme's clip palette (area i = track i). viviv dark's palette starts
// with the original area colours, so the default look is unchanged. AREA_COLOR and AREA_RGB are updated in place when
// the theme changes; the WebGL space reads AREA_RGB each frame, and useAreaTheme re-renders the DOM views.
import { useEffect, useState } from 'react';
import { AREAS, type Area } from '../../../../modules/timeline/types';
import { onGlobalTheme, trackHex } from '../../../theme';
import { AREA_COLOR, hexRgb } from './geometry';

export const AREA_RGB = {} as Record<Area, [number, number, number]>;
let version = 0;
export function syncAreaColours() {
  AREAS.forEach((a, i) => { AREA_COLOR[a] = trackHex(i); AREA_RGB[a] = hexRgb(AREA_COLOR[a]); });
  version++;
}
syncAreaColours();
onGlobalTheme(syncAreaColours);

/** Re-render when the theme changes the area colours. */
export function useAreaTheme(): number {
  const [v, setV] = useState(version);
  useEffect(() => onGlobalTheme(() => setV(version)), []);
  return v;
}
