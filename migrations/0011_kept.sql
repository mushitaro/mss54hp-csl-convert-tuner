-- What the app keeps in a browser and one person's devices should agree on: the VANOS tables to go
-- back to, the results of its checks and measurements, runs left out (src/lib/own-devices/kept.ts).
--
-- One row per account, replaced whole. `version` is what a device says it merged from: a device that
-- merged from an older one is refused and merges again, so no device overwrites what it has not seen.
-- Only accounts named in OWN_DEVICE_ACCOUNTS (functions/_ownDevices.ts).
CREATE TABLE IF NOT EXISTS kept (
    owner      TEXT    NOT NULL PRIMARY KEY,
    version    INTEGER NOT NULL,
    stored_at  INTEGER NOT NULL,
    json_gz    BLOB    NOT NULL
);
