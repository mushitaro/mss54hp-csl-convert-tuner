'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CamTest } from '@/hooks/useCamTest';
import type { CamPlan } from '@/lib/vanos/camController';
import { compareTest, fillView, followPlanFor, orderTestCells, planFor, testFillView, TEST_MATCH, type OrderedTestCell, type StepComparison, type TestSource } from '@/lib/vanos/estimateV2';
import { drivenSource, drivenTestCells, isDriven, orderDriven, planGroup } from '@/lib/vanos/drivenCells';
import type { TodaysChecks } from '@/lib/vanos/checks';
import type { SessionEstimate } from '@/lib/vanos/notebookEstimate';
import type { StepRatio } from '@/lib/vanos/stepResult';
import {
    actualGrid, actualPoints, buildLayers, carCamMap, pairDiff, simOrBase, simSettings, viewData,
    type ActualPoint, type DiffPair, type Layer, type LayerGrid, type SimView, type ViewData,
} from '@/lib/vanos/simLayers';
import type { VEMap } from '@/lib/types';
import { loadedV1 } from '@/components/vanos/shared';
import { againstEarlier, onTable } from '@/lib/vanos/earlier';
import { earlierImage, pickSimulation, simMatch, type SimMatch } from '@/lib/vanos/match';
import { sha256Of } from '@/lib/vanos/notebookEstimate';
import type { TablesSnapshot } from '@/lib/vanos/change';
import { vanosMapTarget } from '@/lib/vanos/vanosMaps';
import { ONE_OPENING, readRoFactor } from '@/lib/vanos/opening';

/**
 * The state the three VANOS tabs share, held by the page so the grid (MAIN) and the surface (GRAPH)
 * read one selection — the RF KORR lesson: a surface that kept its own view drew TUNED beside a grid
 * showing STOCK, with nothing on screen saying so.
 *
 * Everything derived is memoised here and handed down as the same object, because MapVisualizer
 * is memoised on `mapData` and a fresh array per render redraws a Plotly surface (tsunagi-m-mobile
 * §16.3).
 */

export type Cell = { row: number; col: number };
type PerLayer<T> = Record<Layer, T>;

export interface SimMapState { layer: Layer; view: SimView; setting: string; sel: PerLayer<Cell | null> }
export interface DiffState { layer: Layer; pair: DiffPair; sel: PerLayer<Cell | null> }

const NO_SEL: PerLayer<Cell | null> = { intake: null, exhaust: null, overlap: null, ve: null };

/** DIFFERENCE's grid of one layer and pair: the two sides, their difference, and where it is empty. */
export interface DiffView {
    grid: LayerGrid;
    sim: number[][];
    actual: (number | null)[][];
    /** The signed difference, 0 where empty (MapEditor and the surface need numbers). */
    map: VEMap;
    blank: boolean[][];
    /** Cells with a difference to show. */
    filled: number;
}

interface Args {
    binary: ArrayBuffer | null;
    estimates: readonly SessionEstimate[];
    carSha256: string | null;
    camTest: CamTest;
    /** One of the three tabs is on screen: only then is the cam test's result polled. */
    active: boolean;
    /** The tables kept before VANOS writes ("before the test", "previous"; useVanosChange), for a
     *  simulation NEXT carried from before a write (lib/vanos/earlier.ts). */
    earlierTables?: readonly TablesSnapshot[];
    /** The open session's BASE: the image a simulation file with no VE table (version 5 and before)
     *  is compared through, when it is the one the file was computed on (lib/vanos/match.ts). */
    sessionBase?: ArrayBuffer | null;
    /** The VIN the connected DME says and the one the open session's chain was read from. Compared
     *  here and nowhere else; only same / different / not known goes on (match.ts). */
    vin?: { car: string | null; session: string | null };
}

const NO_SNAPS: readonly TablesSnapshot[] = [];

export function useVanosTabs({ binary, estimates, carSha256, camTest, active, earlierTables = NO_SNAPS, sessionBase = null, vin }: Args) {
    const v1 = useMemo(() => loadedV1(estimates, carSha256), [estimates, carSha256]);
    const image0 = useMemo(() => (binary ? new Uint8Array(binary) : null), [binary]);
    // The simulation the tabs read: the newest version 2 in the notebook that is this car's by its
    // tables — not by the whole image, which a PATCH write changes (owner, 2026-12-23; match.ts).
    const sim = useMemo(() => {
        const v2 = estimates.filter((e): e is Extract<SessionEstimate, { kind: 'v2' }> => e.kind === 'v2');
        return pickSimulation(v2, image0, earlierTables);
    }, [estimates, image0, earlierTables]);
    const est = sim?.estimate ?? null;
    // The image the simulation was computed on, when this device has it: the car image itself, or
    // the session's BASE after this session wrote.
    const [baseSha, setBaseSha] = useState<{ of: ArrayBuffer; sha: string } | null>(null);
    useEffect(() => {
        if (!sessionBase) return;
        let live = true;
        void sha256Of(sessionBase).then(sha => { if (live) setBaseSha({ of: sessionBase, sha }); });
        return () => { live = false; };
    }, [sessionBase]);
    const baseImage = useMemo(() => {
        if (!sim) return null;
        if (sim.base === carSha256) return image0;
        return sessionBase && baseSha?.of === sessionBase && baseSha.sha === sim.base ? new Uint8Array(sessionBase) : null;
    }, [sim, carSha256, image0, sessionBase, baseSha]);
    const vinCar = vin?.car ?? null, vinSession = vin?.session ?? null;
    /** Whether the simulation is this car's, and what differs when it is not (match.ts). */
    const match: SimMatch | null = useMemo(
        () => (est && image0 ? simMatch({ est, image: image0, snaps: earlierTables, baseImage, vin: { car: vinCar, session: vinSession } }) : null),
        [est, image0, earlierTables, baseImage, vinCar, vinSession],
    );
    const matches = match ? match.matches : null;
    // What BASELINE's check list reads: version 1's cells, else version 2's read as them.
    // The car's own factor between the VE table's RO and the VANOS maps' (opening.ts). Without a
    // readable image there is no map either, and nothing is tested or written: the simulation is
    // then only shown, on its own rows.
    const roFactor = useMemo(() => (image0 ? readRoFactor(image0) : null) ?? ONE_OPENING, [image0]);
    const fill = useMemo(() => v1?.estimate ?? (est ? fillView(est, roFactor) : null), [v1, est, roFactor]);
    // What RESULT grades against: version 1's cells, else version 2's test steps.
    const testFill = useMemo(() => v1?.estimate ?? (est ? testFillView(est, roFactor) : null), [v1, est, roFactor]);
    /** Always 0 since 2026-12-23: a simulation on another image is shown with what differs
     *  (`match`), not counted and hidden. Kept until the screens stop reading it. */
    const elsewhere = 0;
    const settings = useMemo(() => simSettings(est), [est]);

    // A simulation computed on the table before a VANOS write: the car's steps are compared against
    // that table, not today's (D11). Without that table on this device, nothing is compared.
    const onEarlier = !!match?.earlier;
    const earlierTable = useMemo(() => (image0 ? earlierImage(match, image0, earlierTables) : null), [match, image0, earlierTables]);
    const earlier = match?.earlier ?? null;
    /** Step results as the simulation is compared with them: as measured, or against the earlier table. */
    const vsSim = useCallback((steps: StepRatio[]): StepRatio[] => {
        if (!image0) return steps;
        // A simulation that is not this car's is compared with nothing (design §3.1: 違えば止まる).
        if (match && !match.matches) return [];
        if (!onEarlier) return onTable(steps, image0);
        return earlierTable ? againstEarlier(steps, image0, earlierTable.image, camTest.mapSideAt) : [];
    }, [match, onEarlier, earlierTable, image0, camTest.mapSideAt]);
    const stepsVsSim = useCallback(() => vsSim(camTest.stepResults()), [vsSim, camTest]);

    // ---- SIMULATION MAP ---------------------------------------------------------------------
    const [map, setMap] = useState<SimMapState>({ layer: 'intake', view: 'sim', setting: '', sel: NO_SEL });
    const setting = settings.includes(map.setting) ? map.setting : settings[0] ?? '';
    const image = image0;
    const tables = useMemo(() => buildLayers(image, est, setting), [image, est, setting]);
    const view: SimView = est ? map.view : 'base';
    const mapView: ViewData | null = useMemo(() => (tables ? viewData(tables[map.layer], view) : null), [tables, map.layer, view]);

    // ---- FIELD TEST -------------------------------------------------------------------------
    /** The test cell on screen, as its place in the file. Null until one is picked: then the first
     *  in driving order. */
    const [ftCell, setFtCell] = useState<number | null>(null);
    const [held, setHeld] = useState<StepRatio[]>([]);
    // The held steps, polled like RESULT does: the page does not re-render per sample. Only while a
    // VANOS tab is on screen, and only a CHANGED result is set — every set re-renders the page.
    useEffect(() => {
        if (!active) return;
        const read = () => setHeld(prev => {
            const next = camTest.stepResults();
            return JSON.stringify(next) === JSON.stringify(prev) ? prev : next;
        });
        read();
        const h = setInterval(read, 1000);
        return () => clearInterval(h);
    }, [active, camTest]);
    /**
     * Step 0's list of "today's checks" (BASELINE computes it from the driven region and the
     * simulation's cells and hands it up). A plan is made from that list, not from the file's cells
     * alone (design §3.4 → §3.5): `order` is the test cells in driving order, part load first and
     * full load last, each with whether today's driving reaches it.
     */
    const [today, setToday] = useState<TodaysChecks | null>(null);
    // Where the car was driven and the simulation has no cell (design D8): cells of their own, on
    // the map's breakpoints, their steps searched 5 degrees at a time from what was measured. Not
    // while the simulation is another car's: nothing is measured then (design §3.1).
    const maps = camTest.maps;
    // What a plan goes by: the results measured on the tables the car holds now. One kept from
    // before a write (useCamTest keeps them per car) is against another map and another kf_rf_soll;
    // going by it, the cells a write had moved were taken as tested and left out of the next plan.
    const heldNow = useMemo(() => (image0 ? onTable(held, image0) : held), [held, image0]);
    const drivenCells = useMemo(
        () => (today && matches !== false ? drivenTestCells(today.driven, heldNow) : []),
        [today, matches, heldNow]);
    /** What the test's screens and plans read: the simulation's cells and the driven ones, on the
     *  simulation's grid — or, for a car with no simulation, the driven ones alone. */
    const test: TestSource | null = useMemo(() => {
        if (est) return { roFactor, test: { ...est.test, cells: [...est.test.cells, ...drivenCells] }, results: est.results, maps: est.maps };
        return maps ? drivenSource(maps, roFactor, drivenCells) : null;
    }, [est, maps, drivenCells, roFactor]);
    const compared: StepComparison[] = useMemo(() => (test ? compareTest(test, vsSim(held)) : []), [test, held, vsSim]);
    const cells = test?.test.cells ?? [];
    const order: OrderedTestCell[] = useMemo(() => {
        const file = est ? orderTestCells(est, today) : [];
        const driven = orderDriven(drivenCells, est?.test.cells.length ?? 0);
        // Offered first, then the rest. Among the offered, part load comes before full load (design
        // 0.13), so the driven cells, which are all part load, stand before the file's full-load ones.
        const offered = file.filter(o => o.today.offered);
        const fullLoad = (o: OrderedTestCell) => o.cell.ro >= TEST_MATCH.fullLoadRo;
        return [
            ...offered.filter(o => !fullLoad(o)), ...driven.filter(o => o.today.offered), ...offered.filter(fullLoad),
            ...file.filter(o => !o.today.offered), ...driven.filter(o => !o.today.offered),
        ];
    }, [est, today, drivenCells]);
    const cellIndex = ftCell !== null && ftCell < cells.length ? ftCell : order[0]?.index ?? 0;
    /** The cells the screen lists without being asked for all of them: the ones offered today (a
     *  file with generated cells has a few hundred), or the first few in order while none is, and
     *  the one on screen. */
    const listed: OrderedTestCell[] = useMemo(() => {
        const some = order.some(o => o.today.offered) ? order.filter(o => o.today.offered) : order.slice(0, 8);
        const on = order.find(o => o.index === cellIndex);
        return on && !some.includes(on) ? [...some, on] : some;
    }, [order, cellIndex]);
    /** A plan handed to CAM TEST's editor; `id` remounts the editor so it starts from it. */
    const [draft, setDraft] = useState<{ id: number; plan: CamPlan; rpm: number; ro: number; leftOut: string[] } | null>(null);
    /**
     * Hands a plan to CAM TEST — only for a cell today's driving reaches. False otherwise.
     *
     * A part-load cell gives its cam's ONE plan (design 0.13): every part-load cell of that cam
     * today's driving reaches, followed as a copy of the map (estimateV2 `followPlanFor`) — until
     * the first road run has passed on this car, the same range with no angle changed, which is
     * that run. The simulation's cells and the driven ones are two plans (`planOf`). A full-load
     * cell gives its own steps at a fixed angle, as before.
     */
    const planOf = useCallback((cam: 'intake' | 'exhaust', referenceOnly: boolean): { plan: CamPlan; from: 'simulation' | 'driving' } | null => {
        const group = planGroup(order, cam, heldNow);
        // A driven plan stands on the car's own map, and knows the test's other cells: the points
        // under them stay at the car's angle (followPlanFor).
        const source = group?.from === 'driving' ? (maps ? drivenSource(maps, roFactor, cells) : null) : test;
        if (!group || !source) return null;
        const m = maps?.[cam];
        return { from: group.from, plan: followPlanFor(source, cam, group.cells, { referenceOnly, carMap: (rpm, ro) => (m ? vanosMapTarget(m, rpm, ro) : null) }) };
    }, [order, heldNow, maps, test, cells, roFactor]);
    const takePlan = (i: number): boolean => {
        const cell = cells[i];
        if (!cell || matches === false || !order.find(o => o.index === i)?.today.offered) return false;
        const plan = cell.ro < TEST_MATCH.fullLoadRo ? planOf(cell.cam, !camTest.followChecked)?.plan : est && !isDriven(cell) ? planFor(est, cell) : null;
        if (!plan) return false;
        setDraft(prev => ({ id: (prev?.id ?? 0) + 1, plan, rpm: cell.rpm, ro: cell.ro, leftOut: plan.leftOut ?? [] }));
        return true;
    };

    // ---- DIFFERENCE -------------------------------------------------------------------------
    const [diff, setDiff] = useState<DiffState>({ layer: 've', pair: 'simBase', sel: NO_SEL });
    const actual: ActualPoint[] = useMemo(() => (est ? actualPoints(est, roFactor, compared) : []), [est, roFactor, compared]);
    const diffView: DiffView | null = useMemo(() => {
        if (!tables) return null;
        const t = tables[diff.layer];
        const grid = t.compared ?? t.baseOnly;
        const simT = grid.y.map((_, r) => grid.x.map((__, c) => simOrBase(grid, r, c)));
        const act = actualGrid(grid, actual, image ? carCamMap(image, 'exhaust') : null, image ? carCamMap(image, 'intake') : null);
        const z = grid.y.map((_, r) => grid.x.map((__, c) => {
            const b = grid.base[r][c];
            if (diff.pair === 'simBase') return t.compared ? pairDiff(diff.layer, grid.sim?.[r]?.[c] ?? null, b) : null;
            if (diff.pair === 'actualBase') return pairDiff(diff.layer, act[r][c], b);
            return pairDiff(diff.layer, act[r][c], simT[r][c]);
        }));
        const blank = z.map(row => row.map(v => v === null));
        return {
            grid, sim: simT, actual: act, blank,
            map: { xAxis: grid.x, yAxis: grid.y, data: z.map(row => row.map(v => v ?? 0)) },
            filled: z.flat().filter(v => v !== null && Math.abs(v) >= 0.05).length,
        };
    }, [tables, diff.layer, diff.pair, actual, image]);

    return {
        v1, sim, fill, testFill, matches, match, elsewhere, earlier, stepsVsSim, settings, setting, tables,
        map, setMap, view, mapView,
        ftCell: cellIndex, setFtCell, held, compared, draft, takePlan, planOf, today, setToday, order, listed, test,
        diff, setDiff, actual, diffView,
    };
}

export type VanosTabs = ReturnType<typeof useVanosTabs>;
