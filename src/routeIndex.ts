// The route list for pages that show it (Home, Soon). routes.tsx fills it in. Pages read it from here instead of
// importing routes.tsx, which lazy-imports the pages: that loop would make every hot update a full page reload.
import type { RouteDef } from './routes';

export const routeIndex: { list: RouteDef[] } = { list: [] };
