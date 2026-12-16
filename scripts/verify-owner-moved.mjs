/**
 * verify:owner-moved — the operator's rows are found under the account id the gate gives today.
 *
 * Reported 2026-12-16: SYNC no longer brought back what another device had sent. The store held it
 * (95 sessions), under the operator's m3 account id; since identity moved to the M platform
 * (2026-11-27) the gate puts the platform's id on every request, and every handler asks
 * `owner = ?`. Nothing failed loudly: the list was empty, a restore was a 404, a re-send was a 409.
 * See migrations/0008_owner_moved.sql.
 *
 * Runs the store's own migrations in an in-memory SQLite, fills it as the store was before the move
 * (the operator's rows under the old id, someone else's beside them), applies whatever migrations
 * come after 0007, and then asks the real handlers — as the gate would, with the platform's id:
 * the list, a restore, a re-send, the notebook, and the diagnostics. Without 0008 every one of those
 * fails, which is the report.
 */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { onRequestGet as listSessions, onRequestPost as sendSession } from '../functions/api/sessions/index.ts';
import { onRequestGet as getSession } from '../functions/api/sessions/[id].ts';
import { onRequestGet as getNotebook } from '../functions/api/sessions/[id]/notebook.ts';

/** The operator's account on m3 until 2026-11-27, and the one on the platform it was joined onto. */
const OLD = 'ac5c6c31-5137-4fd7-9b5d-ceb17f98027c';
const NEW = '50e199f8-22c8-4201-b3d8-ea2b15d0d715';
const OTHER = 'other000-0000-4000-8000-000000000001';

let fails = 0;
const check = (n, c, d) => { console.log('  ' + (c ? 'PASS' : 'FAIL') + '  ' + n + (c ? '' : ' — ' + (d ?? ''))); if (!c) fails++; };

const dir = new URL('../migrations/', import.meta.url);
const files = readdirSync(dir).filter(f => /^\d{4}_.*\.sql$/.test(f)).sort();
const before = files.filter(f => f < '0008');
const after = files.filter(f => f >= '0008');
const apply = (db, list) => { for (const f of list) db.exec(readFileSync(new URL(f, dir), 'utf8')); };

/** D1's shape over node:sqlite: prepare → bind → all / first / run, and batch. */
function d1(db) {
    const bound = (sql, v) => {
        const s = db.prepare(sql);
        return {
            sql, v,
            async all() { return { results: s.all(...v) }; },
            async first() { return s.get(...v) ?? null; },
            async run() { return { meta: { changes: Number(s.run(...v).changes) } }; },
        };
    };
    return {
        prepare: (sql) => ({ bind: (...v) => bound(sql, v), ...bound(sql, []) }),
        async batch(list) { return Promise.all(list.map(b => b.run())); },
    };
}

const gz = (v) => gzipSync(Buffer.from(JSON.stringify(v)));
const db = new DatabaseSync(':memory:');
apply(db, before);

// The store as it stood: the operator's rows under the old id, sent from the phone; someone else's.
const putSession = db.prepare('INSERT INTO sessions (id, synced_at, label, created_at, session_json_gz, owner) VALUES (?,?,?,?,?,?)');
putSession.run('sess-phone-0983', 1000, 'Session #983', 900, gz({ id: 'sess-phone-0983' }), OLD);
putSession.run('sess-phone-0984', 2000, 'Session #984', 1900, gz({ id: 'sess-phone-0984' }), OLD);
putSession.run('sess-other-0001', 3000, 'Someone else', 2900, gz({ id: 'sess-other-0001' }), OTHER);
db.prepare('INSERT INTO diagnostics (id, synced_at, created_at, kind, completed, payload_gz, owner) VALUES (?,?,?,?,?,?,?)')
    .run('diag-phone-0001', 2001, 1950, 'log', 1, gz({}), OLD);
db.prepare('INSERT INTO notebook_entries (id, session_id, owner, at, author, kind, body_json, stored_at) VALUES (?,?,?,?,?,?,?,?)')
    .run('note-phone-0001', 'sess-phone-0984', OLD, 1950, 'driver', 'note', JSON.stringify({ kind: 'note', run: 1, t: 1, text: 'x', via: 'voice' }), 2002);
const total = (t) => db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n;
const totals = { sessions: total('sessions'), diagnostics: total('diagnostics'), notebook_entries: total('notebook_entries') };

check('a migration after 0007 is there to move the rows', after.length > 0, 'none after 0007');
apply(db, after);

const RUNS_DB = d1(db);
const as = (owner, extra = {}) => ({ env: { RUNS_DB }, data: { owner: { id: owner, label: '#TEST' } }, ...extra });
const body = async (res) => ({ status: res.status, json: await res.json().catch(() => null) });

// The list SYNC shows, as the gate asks it today.
const list = await body(await listSessions(as(NEW, { request: new Request('https://x/api/sessions') })));
const ids = (list.json?.sessions ?? []).map(s => s.id).sort();
check('SYNC lists the sessions sent from the other device', list.status === 200 && ids.join() === 'sess-phone-0983,sess-phone-0984', JSON.stringify(ids));
check('...and not someone else\'s', !ids.includes('sess-other-0001'));

// Bringing one back.
const restore = await body(await getSession(as(NEW, { params: { id: 'sess-phone-0984' } })));
check('a restore brings it back', restore.status === 200 && restore.json?.id === 'sess-phone-0984', JSON.stringify(restore).slice(0, 120));
const nb = await body(await getNotebook(as(NEW, { params: { id: 'sess-phone-0984' }, request: new Request('https://x/api/sessions/sess-phone-0984/notebook') })));
check('...with its notebook', nb.status === 200 && nb.json?.entries?.length === 1, JSON.stringify(nb));

// Sending it again from this device, as the store last gave it.
const resend = await body(await sendSession(as(NEW, {
    request: new Request('https://x/api/sessions', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: 'sess-phone-0983', label: 'Session #983', createdAt: 900, sessionGz: gz({ id: 'sess-phone-0983' }).toString('base64'), ifStoreSyncedAt: 1000 }),
    }),
})));
check('sending it again replaces the owner\'s own copy (not 409 id_taken)', resend.status === 200, JSON.stringify(resend));

// The diagnostics list asks the same `owner = ?` (functions/api/diagnostics/index.ts).
const diags = db.prepare('SELECT id FROM diagnostics WHERE owner = ?').all(NEW).map(r => r.id);
check('the diagnostics are the owner\'s too', diags.join() === 'diag-phone-0001', JSON.stringify(diags));

// What it must not do.
const left = ['sessions', 'diagnostics', 'notebook_entries'].map(t => db.prepare(`SELECT count(*) AS n FROM ${t} WHERE owner = ?`).get(OLD).n);
check('nothing is left under the old id', left.every(n => n === 0), JSON.stringify(left));
check('someone else\'s row keeps its owner', db.prepare('SELECT owner FROM sessions WHERE id = ?').get('sess-other-0001')?.owner === OTHER);
check('no row is added or lost', Object.entries(totals).every(([t, n]) => total(t) === n), JSON.stringify({ totals, now: { sessions: total('sessions'), diagnostics: total('diagnostics'), notebook_entries: total('notebook_entries') } }));
const snapshot = () => JSON.stringify(db.prepare('SELECT id, owner FROM sessions ORDER BY id').all());
const once = snapshot();
apply(db, after);
check('applied twice, it changes nothing more', snapshot() === once);

console.log(fails === 0 ? 'verify:owner-moved: all checks pass' : `verify:owner-moved: ${fails} FAIL`);
process.exit(fails === 0 ? 0 : 1);
