// Small HTTP helpers every module's routes share.
export interface Ctx { req: Request; url: URL; p: string; q: URLSearchParams; m: string; /** The peer's address. */ ip?: string }
export const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
export const fail = (e: unknown, status = 400) => json({ error: e instanceof Error ? e.message : String(e) }, status);
export const body = async (req: Request) => { try { return (await req.json()) as Record<string, unknown>; } catch { return {}; } };
