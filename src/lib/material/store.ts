/**
 * The definitions kept on this device, so the app opens them with no signal.
 *
 * A database of its own, like the notebook's: adding a store to the session database means raising
 * its version, and an upgrade that another open tab blocks leaves the app without its sessions.
 */

export const MATERIAL_DB_NAME = 'mss54hp-tuner-material';
const DEFINITIONS = 'definitions';

/**
 * `xdf` is what this person read from their own file. `own:*` came from their account's private
 * store. Kept under separate keys, so neither ever replaces the other.
 * `kept:base` is not a definition: the list this browser last agreed on with the account's other
 * devices (lib/own-devices), here so that a cleared localStorage does not take it along.
 */
export type DefinitionKey = 'xdf' | 'own:graph' | 'own:decomp' | 'kept:base';

export interface StoredDefinition {
    key: DefinitionKey;
    /** Edition name for `xdf`, revision number as text for `own:*`. */
    version: string;
    sha256: string;
    savedAt: number;
    value: unknown;
}

function open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(MATERIAL_DB_NAME, 1);
        request.onupgradeneeded = () => { request.result.createObjectStore(DEFINITIONS, { keyPath: 'key' }); };
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => db.close();
            resolve(db);
        };
        request.onerror = () => reject(request.error);
    });
}

export async function readDefinition(key: DefinitionKey): Promise<StoredDefinition | null> {
    const db = await open();
    try {
        return await new Promise((resolve, reject) => {
            const r = db.transaction(DEFINITIONS, 'readonly').objectStore(DEFINITIONS).get(key);
            r.onsuccess = () => resolve((r.result as StoredDefinition | undefined) ?? null);
            r.onerror = () => reject(r.error);
        });
    } finally {
        db.close();
    }
}

/** Resolves once the transaction is on disk, not when the request is accepted. */
export async function writeDefinition(record: StoredDefinition): Promise<void> {
    const db = await open();
    try {
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(DEFINITIONS, 'readwrite');
            tx.objectStore(DEFINITIONS).put(record);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error ?? new Error('The browser did not keep the file.'));
        });
    } finally {
        db.close();
    }
}
