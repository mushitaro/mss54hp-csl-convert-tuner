import type { Env } from './_shared';

/**
 * The accounts whose devices the store keeps alike: definitions (api/definitions) and what the app
 * keeps in a browser (api/kept).
 *
 * Holding `owner_preview` is not enough here, unlike everywhere else in this API. That right belongs
 * to everyone who bought MOROMI. The definitions are other people's work that this app does not hand
 * out, and sending what a browser keeps is not something the privacy policy tells everyone about. So
 * the accounts are named one by one, and with the setting absent nobody is. An account that is not
 * named gets a plain 404.
 */
export interface OwnDevicesEnv extends Env {
    /** Account ids, separated by commas. A Pages secret, so no account id sits in a public file. */
    OWN_DEVICE_ACCOUNTS?: string;
}

export function named(env: OwnDevicesEnv, ownerId: string): boolean {
    return (env.OWN_DEVICE_ACCOUNTS ?? '').split(',').map(s => s.trim()).filter(Boolean).includes(ownerId);
}
