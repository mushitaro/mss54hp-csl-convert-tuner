import { PUBLIC_ID, notServed, objectKey, openOn, refuse, type OpenEnv } from '../_open';

/** GET /api/open/sessions/:id — one public session, whole (src/lib/open/publicSession.ts). */
export const onRequestGet: PagesFunction<OpenEnv> = async ({ params, env }) => {
    if (!openOn(env)) return notServed();
    const id = String(params.id);
    const row = PUBLIC_ID.test(id) ? await env.RUNS_DB.prepare('SELECT id FROM open_sessions WHERE id = ? AND hidden = 0').bind(id).first() : null;
    const object = row ? await env.OPEN_BUCKET.get(objectKey(id)) : null;
    if (!object) return refuse('gone', 'That public session is not there.', 404);
    const body = object.body.pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
    return new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
};
