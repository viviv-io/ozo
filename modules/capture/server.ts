// The dev server's capture route, wired to this project's Staging (server/index.ts imports this only under --dev).
import { PYTHON, STAGING } from '../library';
import { makeRoutes } from './routes';

export const routes = makeRoutes(() => ({ staging: STAGING, python: PYTHON }));
