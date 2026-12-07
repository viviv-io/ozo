// The station's visual pool: every Holo look in holo-arsenal (all families), each with its licence class, the owner's
// on-air choice (kept in the station catalog) and, for third-party looks, the credit watermark it always carries.
import { list, MAKER, originOf } from 'holo-arsenal';
import type { Catalog } from './feed';
import { creditWatermark, lookClass, lookOnAir, type LookClass } from './rights';

export interface LookRow { id: string; name: string; family: string; licence: string; author: string; source: string; cls: LookClass; why: string; nc: boolean; choice: boolean | null; onAir: boolean; credit: string | null }

export function lookRows(cat: Pick<Catalog, 'looks' | 'settings'>): LookRow[] {
  return list().map((d) => {
    const o = originOf(d), v = lookClass(o), choice = cat.looks[d.id]?.onAir;
    return {
      id: d.id, name: d.name, family: d.family, licence: o?.licence ?? '', author: (o?.author ?? '').replace(/@maker/g, MAKER), source: (o?.url ?? o?.source ?? '').replace(/^[a-z]+:\/\//i, ''),
      cls: v.cls, why: v.why, nc: v.nc, choice: choice ?? null, onAir: lookOnAir(v, choice, cat.settings.monetised),
      credit: creditWatermark(d.name, o ?? null, MAKER),
    };
  });
}
