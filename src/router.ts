import { useEffect, useState } from 'react';
/** Hash routes: #/library, #/meld?f=... Each tool demo is one route. A page may have its own places under its route
 *  (#/holo/look/foil-smear): `path` is always the route's own (/holo), `sub` the rest (/look/foil-smear). */
export function useRoute() {
  const read = () => {
    const h = location.hash.replace(/^#/, '') || '/'; const [full, qs = ''] = h.split('?');
    const m = /^(\/[^/]*)(\/.*)?$/.exec(full);
    return { path: m?.[1] ?? full, sub: m?.[2] ?? '', qs: new URLSearchParams(qs) };
  };
  const [r, setR] = useState(read);
  useEffect(() => { const f = () => setR(read()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  return r;
}
export const navigate = (to: string) => { location.hash = to; };
/** Change the address without a new history entry (search text, filters): Back still goes to the place before. */
export const replaceRoute = (to: string) => { if (location.hash !== '#' + to) history.replaceState(history.state, '', '#' + to); };
