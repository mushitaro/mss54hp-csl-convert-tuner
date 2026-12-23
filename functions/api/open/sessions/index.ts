import { LIMITS, checkPublic, measuredOf, secondsOf } from '../../../../src/lib/open/publicSession';
import { isSymptom } from '../../../../src/lib/open/symptoms';
import {
    PUBLIC_ID, ROW_COLUMNS, answer, fromHere, hashCode, newCode, notServed, objectKey, openOn, randomLetters, readCode, refuse, showCode, takeToday, toRow,
    type OpenEnv,
} from '../_open';

const PAGE = 40;

/** GET /api/open/sessions?symptom=&before= — the public sessions, newest first, and how many of each trouble. */
export const onRequestGet: PagesFunction<OpenEnv> = async ({ request, env }) => {
    if (!openOn(env)) return notServed();
    const q = new URL(request.url).searchParams;
    const symptom = q.get('symptom');
    const before = Number(q.get('before') ?? Number.MAX_SAFE_INTEGER);
    if ((symptom !== null && !isSymptom(symptom)) || !Number.isSafeInteger(before)) return refuse('bad_request', 'No such list.', 400);
    const where = `hidden = 0 AND seq < ?1${symptom ? ' AND EXISTS (SELECT 1 FROM json_each(symptoms) WHERE value = ?2)' : ''}`;
    const [rows, counts] = await env.RUNS_DB.batch<Record<string, unknown>>([
        env.RUNS_DB.prepare(`SELECT ${ROW_COLUMNS} FROM open_sessions WHERE ${where} ORDER BY seq DESC LIMIT ${PAGE + 1}`).bind(before, ...(symptom ? [symptom] : [])),
        env.RUNS_DB.prepare("SELECT NULL AS symptom, count(*) AS n FROM open_sessions WHERE hidden = 0 UNION ALL SELECT value, count(*) FROM open_sessions, json_each(symptoms) WHERE hidden = 0 GROUP BY value"),
    ]);
    const list = rows.results.map(toRow);
    return answer({
        sessions: list.slice(0, PAGE), more: list.length > PAGE,
        total: Number(counts.results.find(c => c.symptom === null)?.n ?? 0),
        symptoms: Object.fromEntries(counts.results.filter(c => c.symptom !== null).map(c => [String(c.symptom), Number(c.n)])),
    });
};

async function gunzip(body: ReadableStream<Uint8Array>): Promise<string | null> {
    // Bounded while it inflates: three megabytes of gzip can hold gigabytes.
    const reader = body.pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
    let text = '';
    let bytes = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) return text + decoder.decode();
        bytes += value.byteLength;
        if (bytes > LIMITS.json) { await reader.cancel(); return null; }
        text += decoder.decode(value, { stream: true });
    }
}
const gzip = async (text: string): Promise<ArrayBuffer> => new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();

/**
 * POST /api/open/sessions — publishes one: the body is the public session as gzipped JSON. A first
 * publication is answered with its id and, once, its deletion code; one that sends both back in
 * `x-open-id` and `x-open-code` replaces its own. What is stored is what `checkPublic` copies out of
 * what arrived, never what arrived.
 */
export const onRequestPost: PagesFunction<OpenEnv> = async ({ request, env }) => {
    if (!openOn(env)) return notServed();
    if (!fromHere(request)) return refuse('forbidden', 'From the app only.', 403);
    const declared = Number(request.headers.get('content-length') ?? NaN);
    if (!request.body || !(declared > 0)) return refuse('bad_request', 'Nothing was sent.', 400);
    if (declared > LIMITS.gz) return refuse('too_large', 'This session is too large to publish.', 413);

    const id0 = request.headers.get('x-open-id');
    const code0 = readCode(request.headers.get('x-open-code'));
    let mine: { id: string; hash: string } | null = null;
    if (id0 !== null) {
        const hash = code0 && PUBLIC_ID.test(id0) ? await hashCode(code0) : null;
        const row = hash ? await env.RUNS_DB.prepare('SELECT id FROM open_sessions WHERE id = ? AND code_hash = ?').bind(id0, hash).first<{ id: string }>() : null;
        // Deleted from another device, or never this one's: the tab says so and keeps its copy.
        if (!row || !hash) return refuse('gone', 'That public session is no longer there.', 410);
        mine = { id: row.id, hash };
    }

    let raw: unknown;
    try {
        const text = await gunzip(request.body);
        if (text === null) return refuse('too_large', 'This session is too large to publish.', 413);
        raw = JSON.parse(text);
    } catch {
        return refuse('bad_request', 'The body is not gzipped JSON.', 400);
    }
    const checked = checkPublic(raw);
    if (!checked.ok) return refuse('not_public', checked.problem, 422);
    if (!await takeToday(env)) return refuse('day_full', 'The public store has taken all it takes today.', 429);

    const s = checked.session;
    const gz = await gzip(JSON.stringify(s));
    const columns = [s.month, s.mode, s.software, s.app, JSON.stringify(s.symptoms), secondsOf(s), JSON.stringify(measuredOf(s).slice(0, 80)), s.changes.length, s.writes, gz.byteLength] as const;
    const set = 'month, mode, software, app, symptoms, seconds, measured, changes, writes, bytes';
    const meta = { httpMetadata: { contentType: 'application/json', contentEncoding: 'gzip' } };
    if (mine) {
        await env.OPEN_BUCKET.put(objectKey(mine.id), gz, meta);
        const done = await env.RUNS_DB.prepare(`UPDATE open_sessions SET (${set}) = (?,?,?,?,?,?,?,?,?,?) WHERE id = ? AND code_hash = ?`).bind(...columns, mine.id, mine.hash).run();
        if (!done.meta.changes) {
            // Deleted while this was on its way: the deletion wins.
            await env.OPEN_BUCKET.delete(objectKey(mine.id));
            return refuse('gone', 'That public session is no longer there.', 410);
        }
        return answer({ id: mine.id, replaced: true });
    }
    const id = randomLetters(16).toLowerCase();
    const code = newCode();
    // The object first: a row without one would be a session that opens to nothing.
    await env.OPEN_BUCKET.put(objectKey(id), gz, meta);
    await env.RUNS_DB.prepare(`INSERT INTO open_sessions (id, code_hash, ${set}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id, await hashCode(code), ...columns).run();
    return answer({ id, code: showCode(code), replaced: false });
};

/** DELETE /api/open/sessions — with the deletion code, from any device. The row and the session, for good. */
export const onRequestDelete: PagesFunction<OpenEnv> = async ({ request, env }) => {
    if (!openOn(env)) return notServed();
    if (!fromHere(request)) return refuse('forbidden', 'From the app only.', 403);
    const code = readCode(request.headers.get('x-open-code'));
    if (!code) return refuse('bad_code', 'That is not a deletion code.', 400);
    const row = await env.RUNS_DB.prepare('DELETE FROM open_sessions WHERE code_hash = ? RETURNING id').bind(await hashCode(code)).first<{ id: string }>();
    if (!row) return refuse('gone', 'No public session has this code.', 404);
    await env.OPEN_BUCKET.delete(objectKey(row.id));
    return answer({ deleted: row.id });
};
