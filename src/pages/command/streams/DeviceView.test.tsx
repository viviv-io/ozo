// The device view: an instrument's chain drawn as devices, each with its own knobs, in signal order.
import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaultSound, readSound } from '../../../../modules/broadcast/sound';
import { effectByType } from '../../../../modules/fx/effects/index';
import { DeviceView, devicePanel, openDevices } from './DeviceView';

test('the chain shows as devices with a knob per setting, in order, and a + to add', () => {
  const s = readSound({ ...defaultSound(), fx: { tumut: { version: 1, slots: [
    { id: 's1', type: 'delay', on: true, mix: 0.5, params: {} },
    { id: 's2', type: 'chorus', on: false, mix: 1, params: {} },
  ] } } });
  openDevices('tumut');
  devicePanel.set({ open: true, mode: 'docked' });
  const html = renderToStaticMarkup(<DeviceView s={s} change={() => {}} meters={null} extras={{ voices: [], connected: true, likes: { likes: [], like: async () => null, remove: async () => {} }, load: () => {} }} />);
  const delay = effectByType('delay')!, chorus = effectByType('chorus')!;
  expect(html.indexOf(`aria-label="${delay.name}"`)).toBeLessThan(html.indexOf(`aria-label="${chorus.name}"`));
  expect(html).toContain('50%');
  for (const p of delay.params.filter((x) => !x.options)) expect(html).toContain(p.label);
  expect(html).toContain('Add effect');
});
