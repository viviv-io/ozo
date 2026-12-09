import { describe, expect, it } from 'bun:test';
import '../../../../modules/fxpops/register';
import { beginFxDrag, endFxDrag, effectTypeOfPop, FX_DRAG_TYPE, isFxDrag, readFxDrag } from './PopsRail';

function fakeDt(seed: Record<string, string> = {}): DataTransfer {
  const data = { ...seed };
  const types = Object.keys(data);
  return {
    types,
    effectAllowed: 'all',
    dropEffect: 'none',
    setData(type: string, value: string) { data[type] = value; if (!types.includes(type)) types.push(type); },
    getData(type: string) { return data[type] ?? ''; },
    clearData() { for (const k of Object.keys(data)) delete data[k]; types.length = 0; },
    setDragImage() { /* noop */ },
    files: {} as FileList,
    items: {} as DataTransferItemList,
  } as DataTransfer;
}

describe('PopsRail FX drag session', () => {
  it('effectTypeOfPop strips the fx- prefix after resolve', () => {
    expect(effectTypeOfPop('fx-delay')).toBe('delay');
    expect(effectTypeOfPop('fx-analogfilter')).toBe('analogfilter');
    expect(effectTypeOfPop('mess')).toBe(null);
  });

  it('beginFxDrag sets MIME + session so isFxDrag works even if types are empty', () => {
    endFxDrag();
    const dt = fakeDt();
    beginFxDrag('delay', dt);
    expect(dt.getData(FX_DRAG_TYPE)).toBe('delay');
    expect(dt.getData('text/plain')).toBe('delay');
    // Simulate a dragover DataTransfer that only exposes text/plain (some engines hide custom MIME).
    const over = fakeDt({ 'text/plain': 'delay' });
    expect(isFxDrag(over)).toBe(true);
    expect(readFxDrag(over)).toBe('delay');
    endFxDrag();
    expect(isFxDrag(over)).toBe(false);
    expect(readFxDrag(null)).toBe(null);
  });

  it('isFxDrag trusts MIME type when the session was cleared mid-flight', () => {
    endFxDrag();
    const dt = fakeDt({ [FX_DRAG_TYPE]: 'chorus', 'text/plain': 'chorus' });
    expect(isFxDrag(dt)).toBe(true);
  });
});
