import type { Talk } from '../peer.ts';
import { dscMk60Request } from './peer.ts';

/*
 * What the module says, from the service byte on. How it is laid out is in the code of the SGBD's jobs, which reads
 * it.
 */
export const identity = (talk: Talk): Promise<Uint8Array> => talk.read(dscMk60Request.identity(), { unprepared: true });
export const faults = (talk: Talk): Promise<Uint8Array> => talk.read(dscMk60Request.faults());
