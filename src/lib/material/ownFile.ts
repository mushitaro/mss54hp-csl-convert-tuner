import type { Graph } from '@/lib/calibration-graph/types';
import { graphFromXdf } from './graphFromXdf';
import { readDefinition, writeDefinition } from './store';

/**
 * The definition file a person fetched themselves, checked and kept on this device.
 *
 * The app shows where the author publishes it and never fetches it: getting the file, and what its
 * author allows, is between the two of them.
 */
export const DEFINITION_SOURCE_URL =
    'https://github.com/karter16/CSL_0401_Binary_Disassembly_Notes/tree/master/XDF';
export const DEFINITION_FILE_NAME = 'CSL_0401_Karter16_v3_6_publish.xdf';

/**
 * Editions whose every address has been compared with what this app writes by. Any other file is
 * refused, not opened with a warning: a moved address still reads as a plausible number, and the
 * next step is a flash.
 *
 * The hash is taken with the carriage returns removed, because a git client on Windows may change
 * the line ends of the same file.
 */
const EDITIONS: Readonly<Record<string, string>> = {
    '1917ca02ad7968ff1fa49c636d03e96e7a91f43859d8b004168674b26e7dc06b': 'v3.6',
};

export type DefinitionProblem = 'web-page' | 'other-edition' | 'not-a-definition';

export class DefinitionFileError extends Error {
    readonly problem: DefinitionProblem;
    constructor(problem: DefinitionProblem) { super(problem); this.name = 'DefinitionFileError'; this.problem = problem; }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
    return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}

/** Checks the bytes and reads them. Keeps nothing. `editions` is a parameter for the check only. */
export async function openDefinitionFile(
    bytes: Uint8Array, editions: Readonly<Record<string, string>> = EDITIONS,
): Promise<{ graph: Graph; edition: string; sha256: string }> {
    const sha256 = await sha256Hex(bytes.filter(b => b !== 0x0d));
    const edition = editions[sha256];
    if (!edition) {
        const head = new TextDecoder().decode(bytes.subarray(0, 4096));
        // Saving GitHub's page for the file instead of the file is the likely slip.
        if (/<!doctype html|<html/i.test(head)) throw new DefinitionFileError('web-page');
        throw new DefinitionFileError(/<XDFFORMAT/.test(head) ? 'other-edition' : 'not-a-definition');
    }
    return { graph: graphFromXdf(new TextDecoder().decode(bytes)), edition, sha256 };
}

export async function setDefinitionFile(file: Blob): Promise<void> {
    const { graph, edition, sha256 } = await openDefinitionFile(new Uint8Array(await file.arrayBuffer()));
    await writeDefinition({ key: 'xdf', version: edition, sha256, savedAt: Date.now(), value: graph });
}

export async function readOwnFile(): Promise<Graph | null> {
    return ((await readDefinition('xdf'))?.value as Graph | undefined) ?? null;
}
