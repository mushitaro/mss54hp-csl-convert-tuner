import type { FieldTestScreen } from '@/components/vanos/fieldTestScreen';

/**
 * The hub's ring on FIELD TEST and DIFFERENCE: the one press that is next, in the order the work is
 * done — CONNECTION, LOG, CHECK, START, STOP, SAVE, WRITE, RESET (owner, 2026-12-23). Pure: the page
 * maps the action to its handler and the label to its icon.
 *
 * Nothing here is for a moving car. Every one of these can be said to the assistant instead, except
 * WRITE, which a person presses.
 */
export type VanosRingAction = 'connect' | 'read' | 'log' | 'check' | 'start' | 'stop' | 'save' | 'write' | 'none';

export interface VanosRing {
    label: 'CONNECTION' | 'READ' | 'LOG' | 'CHECK' | 'START' | 'STOP' | 'SAVE' | 'WRITE';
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
    /** The write that is set up changes the car. */
    canWrite: boolean;
}

const ring = (label: VanosRing['label'], action: VanosRingAction, o: Partial<VanosRing> = {}): VanosRing => ({ label, action, disabled: false, parked: false, ...o });

export function vanosRing(f: Facts): VanosRing {
    if (f.recording) {
        // The app has already ended the test and the cams are back: SAVE ends the log too, one press.
        if (f.screen === 'stopped' || f.screen === 'finished') return ring('SAVE', 'save');
        return ring('STOP', 'stop', { disabled: f.screen === 'returning' });
    }
    if (!f.connected) {
        // A finished run can be kept without the car, and a measurement is worth keeping first.
        if (f.unsaved && (f.screen === 'finished' || f.screen === 'stopped' || f.screen === 'releaseSlow')) return ring('SAVE', 'save');
        return ring('CONNECTION', 'connect');
    }
    if (f.tab === 'vanosdiff') return f.unsaved ? ring('SAVE', 'save') : ring('WRITE', 'write', { disabled: !f.canWrite });
    switch (f.screen) {
        case 'bin': return ring('READ', 'read');
        case 'mismatch': return ring('START', 'none', { disabled: true });
        case 'idleTest': case 'idleRetry': return ring('CHECK', 'check', { parked: true, disabled: f.asking });
        case 'followCheck': case 'measure': return ring('START', 'start', { parked: true, disabled: f.asking });
        case 'releaseSlow': case 'finished': case 'stopped': case 'lost': return f.unsaved ? ring('SAVE', 'save') : ring('LOG', 'log');
        default: return ring('LOG', 'log');
    }
}
