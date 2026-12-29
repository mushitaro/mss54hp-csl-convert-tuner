/**
 * How an app reads one piece of data that it does not carry: the same question and the same answers,
 * wherever the data is kept.
 *
 * An app names its sources in the order it trusts them and gets one of four answers. What each
 * source does to be sure of its copy (an edition, a hash, a shape) is the source's own business: it
 * gives a whole copy or throws, never a doubtful one.
 *
 * This file knows no app, no address and no storage, so that another app can take it unchanged.
 */

/** Where a copy came from. */
export type MaterialOrigin =
    /** A file this person set on this device. */
    | 'file'
    /** This account's own copy, brought to this device. */
    | 'account'
    /** Asked from the app's own server each time, for a signed-in owner. */
    | 'served'
    /** Carried by the build. */
    | 'included';

export interface MaterialCopy<T> {
    value: T;
    /** The edition or revision, for the screen that names it. */
    edition: string;
}

export interface MaterialSource<T> {
    from: MaterialOrigin;
    /** `null`: nothing here. `'sign-in'`: there may be, for a signed-in owner. Throws when it cannot tell. */
    read(): Promise<MaterialCopy<T> | null | 'sign-in'>;
}

export type Material<T> =
    | ({ is: 'ready'; from: MaterialOrigin } & MaterialCopy<T>)
    /** No source has it: offer to set it. */
    | { is: 'missing' }
    | { is: 'sign-in' }
    /** A source could not answer: offer to try again, not to set it again. */
    | { is: 'failed'; error: Error };

/** The first source that has it. One that fails does not stop the ones after it. */
export async function readMaterial<T>(sources: readonly MaterialSource<T>[]): Promise<Material<T>> {
    let error: Error | null = null;
    let signIn = false;
    for (const source of sources) {
        try {
            const copy = await source.read();
            if (copy === 'sign-in') signIn = true;
            else if (copy) return { is: 'ready', from: source.from, value: copy.value, edition: copy.edition };
        } catch (e) {
            error ??= e instanceof Error ? e : new Error(String(e));
        }
    }
    if (error) return { is: 'failed', error };
    return { is: signIn ? 'sign-in' : 'missing' };
}
