// Every request to this Pages project goes through the PIN gate (../gate/gate.ts) first.
import { gate, type Env } from '../gate/gate';

export const onRequest = (ctx: { request: Request; env: Env; next: () => Promise<Response> }) => gate(ctx.request, ctx.env, ctx.next);
