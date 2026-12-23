'use client';

import { useCallback, useMemo, useState } from 'react';
import type { CamTest } from '@/hooks/useCamTest';
import type { VanosTabs } from '@/hooks/useVanosTabs';
import type { Cam } from '@/lib/vanos/camCommand';
import { CAM_CONTROLLER_DEFAULTS, type CamPlan } from '@/lib/vanos/camController';
import { degKwToDisplay } from '@/lib/vanos/estimate';
import { flowStep, type FlowFacts, type FlowStep } from '@/lib/vanos/flowStep';
import { followPlanFor, planFor } from '@/lib/vanos/estimateV2';
import { vanosMapTarget } from '@/lib/vanos/vanosMaps';
import { cellsOf, type CamChoice } from './fieldTestCells';

/**
 * What the VANOS work does next, and starting it: the shape FIELD TEST is drawn from, filled from
 * what this branch has.
 *
 * TEMPORARY. The real one is `src/hooks/useVanosFlow.ts`, written with the assistant's tools so the
 * button and the driver's "yes" call the same function. The shape was agreed with it on 2026-12-23;
 * this file goes when that one arrives, and nothing outside the page imports it.
 */

export type PreparedKind = 'idleTest' | 'followCheck' | 'measure';
export interface Prepared { kind: PreparedKind; cam: Cam; plan: CamPlan }
export interface Outcome { ok: boolean; message?: string }
/** One parked test, by the way the command was ended. */
export interface IdleTry { totalS: number | null; dmeReleaseS: number | null; camMoveS: number | null; releasedBy: string | null }
export interface MismatchCell { table: 'intake' | 'exhaust' | 've'; rpm: number; ro: number; car: number; simulation: number }
export interface Mismatch { vin: boolean | null; ve: MismatchCell[]; vanos: MismatchCell[] }
export interface Undone { rpm: number; ro: number; reason: string }

export interface VanosFlow {
    step: FlowStep;
    facts: FlowFacts;
    prepared: Prepared | null;
    /** Makes the plan and puts the start dialog up. `full` = the next full-load cell. */
    prepare: (kind: PreparedKind, choice?: CamChoice) => Outcome;
    /** The dialog's START and the driver's "yes": starts the log if none runs, and sends the first command. */
    start: () => Promise<Outcome>;
    cancel: () => void;
    idleTries: readonly IdleTry[];
    mismatch: Mismatch | null;
    undone: Undone | null;
}

interface Args {
    tabs: VanosTabs;
    camTest: CamTest;
    hasBin: boolean;
    cells: number;
    hasDriving: boolean;
    recording: boolean;
    startRecord: () => Promise<void>;
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

export function useFlowStandIn({ tabs, camTest, hasBin, cells, hasDriving, recording, startRecord }: Args): VanosFlow {
    const est = tabs.sim?.estimate ?? null;
    const ctl = camTest.controller;
    const tries = useMemo<IdleTry[]>(() => {
        const s = camTest.idleReturn?.releasedRungMs ?? null;
        const saved = camTest.idleTest?.rungSeconds ?? null;
        const totalS = s !== null ? s / 1000 : saved;
        return totalS === null ? [] : [{ totalS, dmeReleaseS: null, camMoveS: null, releasedBy: camTest.idleReturn?.releasedBy ?? camTest.idleTest?.releasedBy ?? null }];
    }, [camTest.idleReturn, camTest.idleTest]);
    const slow = tries.some(x => (x.totalS ?? 0) * 1000 > CAM_CONTROLLER_DEFAULTS.followReleaseMaxMs);
    // The simulation's own angles against the car's, cell by cell. A table this app wrote since (the
    // simulation is then compared with the table it was made on) is not a difference.
    const mismatch = useMemo<Mismatch | null>(() => {
        if (!est || tabs.matches !== false || tabs.earlier || !camTest.maps) return null;
        const maps = camTest.maps;
        const vanos = (['intake', 'exhaust'] as const).flatMap(cam => est.maps[cam].car.y_axis.flatMap((ro, r) => est.maps[cam].car.x_axis.flatMap((rpm, c) => {
            const car = degKwToDisplay(cam, vanosMapTarget(maps[cam], rpm, ro)), simulation = est.maps[cam].car.values[r][c];
            return Math.abs(car - simulation) >= 0.5 ? [{ table: cam, rpm, ro, car, simulation }] : [];
        })));
        return { vin: null, ve: [], vanos };
    }, [est, tabs.matches, tabs.earlier, camTest.maps]);
    const facts: FlowFacts = {
        hasBin, hasSimulation: !!est, matches: mismatch ? false : tabs.earlier ? true : tabs.matches, hasDriving,
        idle: camTest.idlePassed && camTest.quickRelease ? 'passed' : slow ? 'slowOnce' : 'todo',
        followChecked: camTest.followChecked, cells,
    };
    const [prepared, setPrepared] = useState<Prepared | null>(null);

    const prepare = useCallback((kind: PreparedKind, choice: CamChoice = 'intake'): Outcome => {
        if (kind === 'idleTest') {
            const maps = camTest.maps;
            if (!maps) return { ok: false, message: 'NO BIN' };
            const here = ctl.mapHere()?.intake ?? vanosMapTarget(maps.intake, 900, 0);
            const to = Math.round(here) >= 5 ? Math.round(here) - 5 : Math.round(here) + 5;
            setPrepared({ kind, cam: 'intake', plan: { kind: 'idle', steps: [{ n: 1, intake: to, exhaust: null, moveMaxRo: 5 }] } });
            return { ok: true };
        }
        const today = cellsOf(tabs.order, choice).filter(o => o.today.offered).map(o => o.cell);
        if (!est || !today.length) return { ok: false, message: 'NO CELLS' };
        const cam = choice === 'full' ? today[0].cam : choice;
        const plan = choice === 'full' ? planFor(est, today[0]) : followPlanFor(est, choice, today, {
            referenceOnly: kind === 'followCheck',
            carMap: (rpm, ro) => { const m = camTest.maps?.[choice]; return m ? vanosMapTarget(m, rpm, ro) : null; },
        });
        setPrepared({ kind, cam, plan });
        return { ok: true };
    }, [camTest.maps, ctl, est, tabs.order]);

    const start = useCallback(async (): Promise<Outcome> => {
        if (!prepared) return { ok: false };
        if (!recording) await startRecord();
        // A plan is taken, and the first command sent, only on cams read in this record: in the first
        // second the last sample is still the previous record's.
        let sent: Outcome = { ok: false };
        for (let i = 0; i < 40; i++) {
            const armed = ctl.arm(prepared.plan);
            sent = armed.ok ? await ctl.next(1) : armed;
            if (sent.ok) break;
            await wait(250);
        }
        if (sent.ok) setPrepared(null);
        return { ok: sent.ok, message: sent.message };
    }, [prepared, recording, startRecord, ctl]);

    const cancel = useCallback(() => setPrepared(null), []);

    return { step: flowStep(facts), facts, prepared, prepare, start, cancel, idleTries: tries, mismatch, undone: null };
}
