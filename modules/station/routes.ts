// Station routes (dev build only): GET /api/station, starfield's quick links (and GET /api/attention) and where it is. Read only;
// answers this Mac and the owner over the tailnet (the iPhone and iPad apps reach it through tailscale serve).
import { fail, json, type Ctx } from '../../server/http';
import { ownerHere } from '../tailnet';
import { thisMac } from '../promo/routes';
import { links } from './index';
import { attention } from './attention';
import { assistantUrl, realHome } from './home';
import { ops } from './ops';
import { SANDBOX } from '../library';

export function makeRoutes(read: typeof links = links, owner = (c: Ctx) => ownerHere(c.req, c.url), waiting: () => unknown = () => attention(), home: () => Promise<unknown> = () => realHome(read)) {
  return async function routes(c: Ctx): Promise<Response | null> {
    if (c.p === '/api/starfield/home') {
      // starfield's new-tab page: servers, attention, waiting-on-you, designs, sites and the assistant's host, in one call.
      if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
      if (c.m !== 'GET') return fail('GET only', 405);
      return json(await home());
    }
    if (c.p === '/api/starfield/ops') {
      // starfield's operator places: agents (live status), sessions and plan usage, local models, MCP, tools, spend.
      if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
      if (c.m !== 'GET') return fail('GET only', 405);
      return json(await ops({ nova: assistantUrl(process.env, read().host), root: SANDBOX || undefined }));
    }
    if (c.p === '/api/attention') {
      // starfield's sky: what's waiting on the owner, ranked. Read only, names only.
      if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
      if (c.m !== 'GET') return fail('GET only', 405);
      return json(waiting());
    }
    if (c.p !== '/api/station') return null;
    if (!owner(c)) return fail('this Mac or its owner on the tailnet only', 403);
    if (c.m !== 'GET') return fail('GET only', 405);
    return json({ ...read(), here: thisMac(c) });
  };
}
export const routes = makeRoutes();
