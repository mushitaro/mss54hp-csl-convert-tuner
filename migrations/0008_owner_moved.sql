-- The operator's rows, under the account id the gate now gives them.
--
-- Every row here was filed under the account m3 resolved when it was sent (0006). Since 2026-11-27
-- m3 no longer answers that itself: identity moved to the M platform (m3 ACCESS_UPSTREAM=platform,
-- then client on 11-28), and introspection is passed through to it. When m3's people were carried
-- there, the operator's m3 account (ac5c6c31-…, the one 0006 named) was joined onto the account the
-- operator already had on the platform (`migrate:m3 --same`, the platform's docs/design.md §8): its
-- sessions and rights now belong to 50e199f8-…, and ac5c6c31-… exists nowhere any more. So the gate
-- has put 50e199f8-… on every request since, and every query here carries `owner = ?`:
--
--   - SYNC's list (GET /api/sessions) answered with nothing — the sessions sent from the other
--     device were there, under the old id, and nobody could see them;
--   - a restore (GET /api/sessions/:id) and its notebook answered 404;
--   - sending one of those sessions again answered 409 id_taken, as if it were someone else's.
--
-- Measured on the store, 2026-12-16 (read only): sessions 95, diagnostics 116, notebook_entries 24,
-- all under ac5c6c31-…, none under any other owner; on the platform, no account ac5c6c31-…, and every
-- tuner-preview session belongs to 50e199f8-…. This moves those rows to the id the gate gives, and
-- touches no other owner's. Nothing in the code changes: the code was right about an id that moved.
--
-- Before applying remotely (the operator's decision — it writes to the store):
--   npm run wrangler -- d1 export mss54hp-tuner-runs --remote --output <outside git>
-- note the time-travel point, and count by owner before and after (the totals must match):
--   SELECT owner, count(*) FROM sessions GROUP BY owner;   -- and diagnostics, notebook_entries
-- then `npm run db:migrate:remote`. Pinned by `npm run verify:owner-moved`.

UPDATE sessions         SET owner = '50e199f8-22c8-4201-b3d8-ea2b15d0d715' WHERE owner = 'ac5c6c31-5137-4fd7-9b5d-ceb17f98027c';
UPDATE diagnostics      SET owner = '50e199f8-22c8-4201-b3d8-ea2b15d0d715' WHERE owner = 'ac5c6c31-5137-4fd7-9b5d-ceb17f98027c';
UPDATE notebook_entries SET owner = '50e199f8-22c8-4201-b3d8-ea2b15d0d715' WHERE owner = 'ac5c6c31-5137-4fd7-9b5d-ceb17f98027c';
