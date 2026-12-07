// bilib's routes wired to this project (server/index.ts): Staging and never-distribute on the dev server only, model
// names in flavours with AI. Every route answers this Mac only.
import { AI, DEV } from '../mode';
import { PYTHON, SANDBOX, STAGING } from '../library';
import { makeRoutes } from './routes';

export const routes = makeRoutes(() => (SANDBOX ? { staging: STAGING, python: PYTHON, project: SANDBOX } : null), DEV, AI);
