import { expect, test } from 'bun:test';
import { routeAfterReload } from './routeAfterReload';

test('after a reload the saved route never overwrites a place already open (Sites is not dragged back to the Command center)', () => {
  expect(routeAfterReload('#/command/sites', '#/command')).toBeNull();
  expect(routeAfterReload('#/command', '#/command/sites')).toBeNull();     // the address survived the reload: nothing to restore
  expect(routeAfterReload('#/command/sites', '#/command/sites')).toBeNull();
});
test('it still restores the route when the page came up at the bare root', () => {
  expect(routeAfterReload('', '#/command/sites')).toBe('#/command/sites');
  expect(routeAfterReload('#/', '#/command/sites')).toBe('#/command/sites');
  expect(routeAfterReload('', undefined)).toBeNull();
});
