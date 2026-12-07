import { expect, test } from 'bun:test';
import { DEFAULT_AUTOPILOT } from '../../../../modules/broadcast/autopilot';
import { pilotLine } from './AutopilotCard';

const at = (t: number) => `t${t}`;
test('the card says who steers, since when, and when the autopilot takes over', () => {
  expect(pilotLine({ settings: DEFAULT_AUTOPILOT, now: 10, steering: { who: 'autopilot', since: 7, takesOverAt: null, lastFrom: null } }, at).badge).toBe('Autopilot on, steering since t7');
  const you = pilotLine({ settings: DEFAULT_AUTOPILOT, now: 0, steering: { who: 'you', since: 0, takesOverAt: 120_000, lastFrom: 'blend' } }, at);
  expect(you.badge).toBe("You're steering");
  expect(you.line).toContain('takes over at t120000 (in 2 min)');
  expect(you.line).toContain('Last touch: blend');
  expect(pilotLine({ settings: { ...DEFAULT_AUTOPILOT, on: false }, now: 0, steering: { who: 'you', since: 0, takesOverAt: null, lastFrom: null } }, at).line).toBe('Autopilot is off.');
});
