// Every request to this Pages project goes through the PIN gate (../../ozo-fm/gate/gate.ts, the same gate as the other sites) first.
import { gate, type Env } from '../../ozo-fm/gate/gate';

export const onRequest = (ctx: { request: Request; env: Env; next: () => Promise<Response> }) => gate(ctx.request, ctx.env, ctx.next);
