-- Sessions published without signing in (operator, 2026-12-23): the row the public list reads. The
-- session itself is one gzipped JSON in R2 (binding OPEN_BUCKET, key open/<id>.json.gz).
--
-- Nobody is recorded: no account, no address, no device, and no time but the month the session is of.
-- `seq` is the order they came in, which is all "newest first" needs. `code_hash` is the SHA-256 of the
-- deletion code, which only the person who published it has; the code itself is never stored.
-- `hidden` is the operator's: 1 takes a row out of the list and refuses its reads, without deleting it.
--
-- What a session may hold is src/lib/open/publicSession.ts, run by the server on what arrives; the
-- privacy policy says it in words (m3 content/privacy-policy.md, #open-sessions).
CREATE TABLE IF NOT EXISTS open_sessions (
    seq        INTEGER PRIMARY KEY AUTOINCREMENT,
    id         TEXT    NOT NULL UNIQUE,
    code_hash  TEXT    NOT NULL UNIQUE,
    month      TEXT    NOT NULL,
    mode       TEXT    NOT NULL,
    software   TEXT,
    app        TEXT,
    symptoms   TEXT    NOT NULL DEFAULT '[]',
    seconds    INTEGER NOT NULL DEFAULT 0,
    measured   TEXT    NOT NULL DEFAULT '[]',
    changes    INTEGER NOT NULL DEFAULT 0,
    writes     INTEGER NOT NULL DEFAULT 0,
    bytes      INTEGER NOT NULL DEFAULT 0,
    hidden     INTEGER NOT NULL DEFAULT 0
);

-- How many were stored on a day over everybody, so the free store has a ceiling. No row of it says
-- which session: a day's number, kept for the last week.
CREATE TABLE IF NOT EXISTS open_days (
    day TEXT PRIMARY KEY,
    n   INTEGER NOT NULL DEFAULT 0
);
