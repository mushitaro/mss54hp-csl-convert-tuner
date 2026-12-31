import type { StopReason } from '@/lib/vanos/camCommand';
import type { CamPlan, CamState } from '@/lib/vanos/camController';
import type { FlowStep } from '@/lib/vanos/flowStep';
import type { UnplugPhase } from '@/hooks/useVanosFlow';

/**
 * Which FIELD TEST screen is up, as a pure function of the car, the log and the work's next step
 * (`flowStep`). The tab, the graph and the hub's ring all read this one answer, so they cannot show
 * three different moments of the same drive.
 */
export type FieldTestScreen =
    // Before a run: the work's own steps.
    | FlowStep
    // The driver said yes, and the car has not been commanded yet.
    | 'starting'
    // The pulled-cable check, by where the cable is.
    | 'unplugPull' | 'unplugReplug' | 'unplugLooking'
    // While a log records.
    | 'recording' | 'idleMoving' | 'following' | 'measuring' | 'waiting' | 'enough' | 'fullLoad'
    // A run ending, and what it left.
    | 'returning' | 'stopped' | 'lost' | 'finished';

export interface ScreenFacts {
    step: FlowStep;
    /** A test is being started (useVanosFlow `running`). */
    starting: boolean;
    /** Where the pulled-cable check is; null when none runs. */
    unplug: UnplugPhase | null;
    /** A log is running. */
    recording: boolean;
    /** The cable is up. */
    connected: boolean;
    /** The workspace holds a run that is not saved. */
    unsaved: boolean;
    cam: Pick<CamState, 'phase' | 'plan' | 'step' | 'stopReason' | 'releasedBy'> & Partial<Pick<CamState, 'seenLater'>>;
    /** Every place of the stage has the visits it needs. */
    enough: boolean;
}

/** The plan changes no angle: the first road run. */
export const isFollowCheck = (plan: CamPlan | null) => plan?.kind === 'follow' && plan.steps.every(s => (s.stage ?? 0) === 0);
/** The plan measures: angles change. */
export const isMeasure = (plan: CamPlan | null) => !!plan && plan.kind !== 'idle' && !isFollowCheck(plan);

/** Whether the run has something to compare: it got as far as a changed angle. */
export const hasResult = (plan: CamPlan | null, step: number) => isMeasure(plan) && step >= 2;

/** Ended because someone ended it, not because a condition was met. */
export const endedByPerson = (r: StopReason | null) => r === null || r === 'operator' || r === 'recordEnded' || r === 'testEnd';
/** No sample came after the stop: whether the cam went back is not known. */
export const endedByLink = (r: StopReason | null) => r === 'linkLost' || r === 'noSamples';

export function fieldTestScreen(f: ScreenFacts): FieldTestScreen {
    const { phase, plan, stopReason, releasedBy } = f.cam;
    const commanded = phase !== 'idle' && phase !== 'armed';
    // Confirmed at the stop, or by the samples that came again after it.
    const seenBack = releasedBy !== null || f.cam.seenLater === 'back' || f.cam.seenLater === 'heldThenBack';

    if (f.unplug) return f.unplug === 'pull' ? 'unplugPull' : f.unplug === 'replug' ? 'unplugReplug' : 'unplugLooking';
    if (f.starting && (!commanded || phase === 'stopped')) return 'starting';

    if (f.recording && plan && commanded) {
        if (plan.kind === 'idle') return phase === 'stopped' ? f.step : 'idleMoving';
        if (phase === 'stopping' || phase === 'mapFollow') return 'returning';
        if (phase === 'stopped') return endedByLink(stopReason) && !seenBack ? 'lost' : isFollowCheck(plan) && endedByPerson(stopReason) ? 'following' : endedByPerson(stopReason) ? 'finished' : 'stopped';
        if (isFollowCheck(plan)) return 'following';
        if (plan.kind === 'drive') return 'fullLoad';
        if (f.enough) return 'enough';
        return phase === 'following' ? 'measuring' : 'waiting';
    }
    if (f.recording) return 'recording';

    // The run is over and still in the workspace: what happened stays up until it is saved.
    if (f.unsaved && phase === 'stopped' && plan && plan.kind !== 'idle') {
        if (endedByLink(stopReason) || (!f.connected && releasedBy === null)) return f.connected ? 'stopped' : 'lost';
        if (!endedByPerson(stopReason)) return 'stopped';
        if (isMeasure(plan)) return 'finished';
    }
    return f.step;
}

/** The screens with a run on them: the graph shows the cam, the strip above it the live values. */
export const isDriving = (s: FieldTestScreen) =>
    s === 'recording' || s === 'following' || s === 'measuring' || s === 'waiting' || s === 'enough' || s === 'fullLoad'
    || s === 'returning' || s === 'stopped' || s === 'lost' || s === 'finished';
