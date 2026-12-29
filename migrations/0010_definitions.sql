-- The calibration definitions one account keeps for its own devices: the parameter catalog the
-- CALIBRATION tab reads, and the code listing beside it.
--
-- Only accounts named in the DEFINITION_OWNERS setting can read or write here
-- (functions/api/definitions/index.ts); anyone else gets the answer they would get if this table did
-- not exist. It is a private copy for that person's phone, head unit and desk, not a way to hand the
-- definitions to somebody.
--
-- `revision` only goes up: a device still running an older build must not put its older copy back
-- over a newer one.
CREATE TABLE IF NOT EXISTS definitions (
    owner      TEXT    NOT NULL,
    part       TEXT    NOT NULL,
    revision   INTEGER NOT NULL,
    sha256     TEXT    NOT NULL,
    stored_at  INTEGER NOT NULL,
    json_gz    BLOB    NOT NULL,
    PRIMARY KEY (owner, part)
);
