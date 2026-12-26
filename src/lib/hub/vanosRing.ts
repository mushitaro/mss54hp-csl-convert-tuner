import type { FieldTestScreen } from '@/components/vanos/fieldTestScreen';

/**
 * The hub's ring on FIELD TEST and DIFFERENCE: the one press that is next, in the order the work is
 * done — CONNECTION, LOG, CHECK, START, STOP, SAVE, WRITE, RESET (owner, 2026-12-23). Pure: the page
 * maps the action to its handler and the label to its icon.
 *
 * RESET is the adaptations' after a write, and SYNC the desk's: a new simulation sent to the car.
 *
 * Nothing here is for a moving car. Every one of these can be said to the assistant instead, except
 * WRITE, which a person presses.
 */
export type VanosRingAction = 'connect' | 'read' | 'log' | 'check' | 'start' | 'stop' | 'save' | 'write' | 'reset' | 'sync' | 'none';

export interface VanosRing {
    label: 'CONNECTION' | 'READ' | 'LOG' | 'CHECK' | 'START' | 'STOP' | 'SAVE' | 'WRITE' | 'RESET' | 'SYNC';
    action: VanosRingAction;
    disabled: boolean;
    /** Press it parked: the line under the status row says so. */
    parked: boolean;
}

interface Facts {
    tab: 'vanostest' | 'vanosdiff';
    connected: boolean;
    recording: boolean;
    screen: FieldTestScreen;
    /** The start dialog is up: the answer is in it. */
    asking: boolean;
    /** The workspace holds a run that is not saved. */
    unsaved: boolean;
    /** The next write's bytes already differ from the car's: a table, a patch or a RESTORE is set. */
    armed: boolean;
    /** DIFFERENCE has something to write. */
    canWrite: boolean;
    /** A write just reached the car; its adaptations are still the old map's, or were reset. */
    written: 'learned' | 'reset' | null;
    /** DIFFERENCE shows a result of this session's own drive. */
    hasResult: boolean;
    /** That result is the drive after the write. */
    after: boolean;
    /** A simulation run again is on screen and has not been sent to the car's session. */
    toSend: boolean;
}

const ring = (label: VanosRing['label'], action: VanosRingAction, o: Partial<VanosRing> = {}): VanosRing => ({ label, action, disabled: false, parked: false, ...o });

export function vanosRing(f: Facts): VanosRing {
    // A test already asked for is on its way: nothing to press until the log runs.
    if (f.screen === 'starting' && !f.recording) return ring('START', 'none', { disabled: true });
    if (f.recording) {
        // The app has already ended the test and the cams are back: SAVE ends the log too, one press.
        if (f.screen === 'stopped' || f.screen === 'finished') return ring('SAVE', 'save');
        return ring('STOP', 'stop', { disabled: f.screen === 'returning' });
    }
    // The desk's step, with or without a cable.
    if (f.tab === 'vanosdiff' && f.toSend && !f.unsaved) return ring('SYNC', 'sync');
    if (!f.connected) {
        // A finished run can be kept without the car, and a measurement is worth keeping first.
        if (f.unsaved && (f.screen === 'finished' || f.screen === 'stopped' || f.screen === 'releaseSlow' || f.screen === 'unplugFailed')) return ring('SAVE', 'save');
        return ring('CONNECTION', 'connect');
    }
    if (f.tab === 'vanosdiff') {
        if (f.unsaved) return ring('SAVE', 'save');
        // Something set to write, such as a RESTORE straight after a write, comes first.
        if (f.armed) return ring('WRITE', 'write');
        // After a write: clear what the DME learned on the old map, then drive. A RESTORE too, though
        // the cells measured on the table it brought back can be written again.
        if (f.written === 'learned' && !f.after) return ring('RESET', 'reset');
        if (f.written && !f.hasResult) return ring('LOG', 'log');
        return ring('WRITE', 'write', { disabled: !f.canWrite });
    }
    switch (f.screen) {
        case 'bin': return ring('READ', 'read');
        // A run is kept before anything else: here nothing more can be measured on it.
        // The patches the test needs are not in the car: the press is the write, once they are set
        // (under PATCH in STARTUP, or by the assistant up to the WRITE screen).
        case 'patch': return ring('WRITE', 'write', { disabled: !f.armed });
        case 'mismatch': return f.unsaved ? ring('SAVE', 'save') : ring('START', 'none', { disabled: true });
        case 'idleTest': case 'idleRetry': case 'unplugCheck': return ring('CHECK', 'check', { parked: true, disabled: f.asking });
        case 'followCheck': case 'measure': return ring('START', 'start', { parked: true, disabled: f.asking });
        case 'releaseSlow': case 'unplugFailed': case 'finished': case 'stopped': case 'lost': return f.unsaved ? ring('SAVE', 'save') : ring('LOG', 'log');
        default: return ring('LOG', 'log');
    }
}
