import {
    MAX_GZ_BYTES, bad, blobToBase64, decodeBase64, isGzip, ok, ownerOf, unauthorized,
} from '../../_shared';
import { named } from '../../_ownDevices';
// Type-only, on its own line: verify:kept loads this file through Node's type stripping.
import type { OwnDevicesEnv } from '../../_ownDevices';

/** What an account's devices keep alike (migrations/0011). Who may: _ownDevices.ts. */
interface Row { version: number; json_gz: ArrayBuffer | number[] }

const absent = () => bad('Not found.', 404);

/** GET /api/kept — the stored items, or version 0 when nothing is stored yet. */
export const onRequestGet: PagesFunction<OwnDevicesEnv> = async ({ env, data }) => {
    const owner = ownerOf(data);
    if (!owner) return unauthorized();
    if (!named(env, owner.id)) return absent();
    const row = await env.RUNS_DB.prepare('SELECT version, json_gz FROM kept WHERE owner = ?').bind(owner.id).first<Row>();
    return ok(row ? { version: row.version, jsonGz: blobToBase64(row.json_gz) } : { version: 0, jsonGz: null });
};

/**
 * POST /api/kept { from, jsonGz } — replaces what is stored, if `from` is still its version.
 * `stored: false` means another device got there first; the caller reads again and merges.
 */
export const onRequestPost: PagesFunction<OwnDevicesEnv> = async ({ request, env, data }) => {
    const owner = ownerOf(data);
    if (!owner) return unauthorized();
    if (!named(env, owner.id)) return absent();

    let body: { from: number; jsonGz: string };
    try { body = await request.json<{ from: number; jsonGz: string }>(); } catch { return bad('Body is not JSON.'); }
    if (!body || !Number.isInteger(body.from) || body.from < 0) return bad('from must be a whole number from 0.');
    let bytes: Uint8Array;
    try { bytes = decodeBase64(body.jsonGz); } catch { return bad('jsonGz is not valid base64.'); }
    if (!isGzip(bytes)) return bad('jsonGz is not gzip data.');
    if (bytes.byteLength > MAX_GZ_BYTES) return bad('Too large.', 413);

    // The version is checked by the statement that writes, so two devices cannot both pass it.
    const result = body.from === 0
        ? await env.RUNS_DB.prepare('INSERT INTO kept (owner, version, stored_at, json_gz) VALUES (?,1,?,?) ON CONFLICT(owner) DO NOTHING')
            .bind(owner.id, Date.now(), bytes).run()
        : await env.RUNS_DB.prepare('UPDATE kept SET version = version + 1, stored_at = ?, json_gz = ? WHERE owner = ? AND version = ?')
            .bind(Date.now(), bytes, owner.id, body.from).run();
    return ok({ stored: result.meta.changes > 0 });
};
