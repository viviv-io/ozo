import { expect, test } from 'bun:test';
import { checkout, type Git } from './index';

const fake = (m: Record<string, string | null>): Git => (a) => (a.join(' ') in m ? m[a.join(' ')] : null);

test('a dev checkout two behind origin, with the app one behind', () => {
  const c = checkout('abc1234def', fake({
    'branch --show-current': 'dev', 'rev-parse --short=9 HEAD': 'aaa111222', 'rev-parse --short=9 origin/dev': 'bbb333444',
    'rev-list --count HEAD..origin/dev': '2', 'status --porcelain --untracked-files=no': '', 'cat-file -e abc1234def^{commit}': '',
    'rev-list --count abc1234def..origin/dev': '1',
  }));
  expect(c).toEqual({ branch: 'dev', head: 'aaa111222', originHead: 'bbb333444', behind: 2, dirty: false, app: { commit: 'abc1234de', behind: 1 } });
});

test('an app commit this checkout does not know, and a bad one', () => {
  const g = fake({ 'branch --show-current': 'main', 'rev-parse --short=9 HEAD': 'a', 'rev-parse --short=9 origin/main': 'a', 'rev-list --count HEAD..origin/main': '0', 'status --porcelain --untracked-files=no': ' M x' });
  expect(checkout('deadbeef', g).app).toEqual({ commit: 'deadbeef', behind: null });
  expect(checkout('nope;rm', g).app).toBeNull();
  expect(checkout(null, g).dirty).toBe(true);
});

test('detached: no branch, no behind', () => {
  const c = checkout(null, fake({ 'branch --show-current': '', 'rev-parse --short=9 HEAD': 'a' }));
  expect(c.branch).toBeNull(); expect(c.behind).toBeNull();
});
