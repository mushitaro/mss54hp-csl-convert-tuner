import {
    MAX_GZ_BYTES, bad, blobToBase64, decodeBase64, isGzip, ok, ownerOf, unauthorized,
} from '../../_shared';
import { named } from '../../_ownDevices';
// Type-only, on its own line: verify:material loads this file through Node's type stripping.
import type { OwnDevicesEnv } from '../../_ownDevices';

/** The definitions an account keeps for its own devices (migrations/0010). Who may: _ownDevices.ts. */
const PARTS = ['graph', 'decomp'];

const absent = () => bad('Not found.', 404);

/** GET /api/definitions — what is stored. With `?part=`, that part itself, still gzipped. */
export const onRequestGet: PagesFunction<OwnDevicesEnv> = async ({ request, env, data }) => {
    const owner = ownerOf(data);
    if (!owner) return unauthorized();
    if (!named(env, owner.id)) return absent();

    const part = new URL(request.url).searchParams.get('part');
    if (part === null) {
        const { results } = await env.RUNS_DB
            .prepare('SELECT part, revision, sha256 FROM definitions WHERE owner = ? ORDER BY part')
            .bind(owner.id)
            .all();
        return ok({ parts: results });
    }
    const row = await env.RUNS_DB
        .prepare('SELECT part, revision, sha256, json_gz FROM definitions WHERE owner = ? AND part = ?')
        .bind(owner.id, part)
        .first<{ part: string; revision: number; sha256: string; json_gz: ArrayBuffer | number[] }>();
    if (!row) return absent();
    return ok({ part: row.part, revision: row.revision, sha256: row.sha256, jsonGz: blobToBase64(row.json_gz) });
};

interface StoreBody { part: string; revision: number; sha256: string; jsonGz: string }

/** POST /api/definitions — store one part. An older revision never replaces a newer one. */
export const onRequestPost: PagesFunction<OwnDevicesEnv> = async ({ request, env, data }) => {
    const owner = ownerOf(data);
    if (!owner) return unauthorized();
    if (!named(env, owner.id)) return absent();

    let body: StoreBody;
    try { body = await request.json<StoreBody>(); } catch { return bad('Body is not JSON.'); }
    if (!body || !PARTS.includes(body.part)) return bad('Unknown part.');
    if (!Number.isInteger(body.revision) || body.revision < 1) return bad('revision must be a whole number from 1.');
    if (typeof body.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(body.sha256)) return bad('sha256 is not a SHA-256.');

    let bytes: Uint8Array;
    try { bytes = decodeBase64(body.jsonGz); } catch { return bad('jsonGz is not valid base64.'); }
    if (!isGzip(bytes)) return bad('jsonGz is not gzip data.');
    if (bytes.byteLength > MAX_GZ_BYTES) return bad('Too large.', 413);

    // One statement, so two devices sending at once cannot both read "older" and both write.
    const result = await env.RUNS_DB.prepare(`
        INSERT INTO definitions (owner, part, revision, sha256, stored_at, json_gz) VALUES (?,?,?,?,?,?)
        ON CONFLICT(owner, part) DO UPDATE SET
            revision = excluded.revision, sha256 = excluded.sha256,
            stored_at = excluded.stored_at, json_gz = excluded.json_gz
        WHERE excluded.revision > definitions.revision
    `).bind(owner.id, body.part, body.revision, body.sha256, Date.now(), bytes).run();
    return ok({ stored: result.meta.changes > 0 });
};
