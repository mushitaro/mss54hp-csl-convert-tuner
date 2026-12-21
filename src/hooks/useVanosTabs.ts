'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CamTest } from '@/hooks/useCamTest';
import type { CamPlan } from '@/lib/vanos/camController';
import { compareTest, fillView, partLoadFirst, planFor, testFillView, TEST_MATCH, type StepComparison } from '@/lib/vanos/estimateV2';
import { vanosMapTarget } from '@/lib/vanos/vanosMaps';
import type { SessionEstimate } from '@/lib/vanos/notebookEstimate';
import type { StepRatio } from '@/lib/vanos/stepResult';
import {
    actualGrid, actualPoints, buildLayers, carCamMap, pairDiff, simOrBase, simSettings, viewData,
    type ActualPoint, type DiffPair, type Layer, type LayerGrid, type SimView, type ViewData,
} from '@/lib/vanos/simLayers';
import type { VEMap } from '@/lib/types';
import { loadedV1, loadedV2, useBinMatches } from '@/components/vanos/shared';
import { againstEarlier, findEarlierTable, onTable } from '@/lib/vanos/earlier';
import type { TablesSnapshot } from '@/lib/vanos/change';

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
}

export function useVanosTabs({ binary, estimates, carSha256, camTest, active, earlierTables = [] }: Args) {
    const v1 = useMemo(() => loadedV1(estimates, carSha256), [estimates, carSha256]);
    const sim = useMemo(() => loadedV2(estimates, carSha256), [estimates, carSha256]);
    const est = sim?.estimate ?? null;
    const matches = useBinMatches(sim, binary);
    // What BASELINE's check list reads: version 1's cells, else version 2's read as them.
    const fill = useMemo(() => v1?.estimate ?? (est ? fillView(est) : null), [v1, est]);
    // What RESULT grades against: version 1's cells, else version 2's test steps.
    const testFill = useMemo(() => v1?.estimate ?? (est ? testFillView(est) : null), [v1, est]);
    /** Simulations in the notebook computed on another car image: not used, and said so. */
    const elsewhere = useMemo(() => (sim ? 0 : estimates.filter(e => e.kind !== 'bad' && e.base !== carSha256).length), [sim, estimates, carSha256]);
    const settings = useMemo(() => simSettings(est), [est]);

    // A simulation computed on the table before a VANOS write: the car's steps are compared against
    // that table, not today's (D11). Without that table on this device, nothing is compared.
    const image0 = useMemo(() => (binary ? new Uint8Array(binary) : null), [binary]);
    const onEarlier = !!sim && !!carSha256 && sim.base !== carSha256;
    const earlierTable = useMemo(() => (onEarlier && est && image0 ? findEarlierTable(est, image0, earlierTables) : null), [onEarlier, est, image0, earlierTables]);
    const earlier = onEarlier ? { at: earlierTable?.snap.at ?? null } : null;
    /** Step results as the simulation is compared with them: as measured, or against the earlier table. */
    const vsSim = useCallback((steps: StepRatio[]): StepRatio[] => {
        if (!image0) return steps;
        if (!onEarlier) return onTable(steps, image0);
        return earlierTable ? againstEarlier(steps, image0, earlierTable.image, camTest.mapSideAt) : [];
    }, [onEarlier, earlierTable, image0, camTest.mapSideAt]);
    const stepsVsSim = useCallback(() => vsSim(camTest.stepResults()), [vsSim, camTest]);

    // ---- SIMULATION MAP ---------------------------------------------------------------------
    const [map, setMap] = useState<SimMapState>({ layer: 'intake', view: 'sim', setting: '', sel: NO_SEL });
    const setting = settings.includes(map.setting) ? map.setting : settings[0] ?? '';
    const image = image0;
    const tables = useMemo(() => buildLayers(image, est, setting), [image, est, setting]);
    const view: SimView = est ? map.view : 'base';
    const mapView: ViewData | null = useMemo(() => (tables ? viewData(tables[map.layer], view) : null), [tables, map.layer, view]);

    // ---- FIELD TEST -------------------------------------------------------------------------
    const [ftCell, setFtCell] = useState(0);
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
    const compared: StepComparison[] = useMemo(() => (est ? compareTest(est, vsSim(held)) : []), [est, held, vsSim]);
    const cells = est?.test.cells ?? [];
    const cellIndex = Math.min(ftCell, Math.max(0, cells.length - 1));
    /** A plan handed to CAM TEST's editor; `id` remounts the editor so it starts from it. */
    const [draft, setDraft] = useState<{ id: number; plan: CamPlan; rpm: number; partLoadRo: number | null; leftOut: string[] } | null>(null);
    /**
     * A full-load cell is handed over as the same angles at part load until each has a part-load
     * result near that rpm: the controller refuses the full-load steps before that (design §3.5), and
     * a file of full-load cells only (the first real one, 2026-12-18) would otherwise leave nothing
     * to arm. Pressing PLAN again once they are compared hands over the full-load steps.
     */
    const takePlan = (i: number) => {
        const cell = est?.test.cells[i];
        if (!est || !cell) return;
        const full = planFor(est, cell);
        const map = camTest.maps?.[cell.cam] ?? null;
        const needed = cell.ro >= TEST_MATCH.fullLoadRo && !!map && full.steps.some(st => {
            const a = st[cell.cam];
            return a !== null && Math.abs(a - vanosMapTarget(map, cell.rpm, cell.ro)) > 0.75 && !camTest.partLoadCompared(cell.cam, a, cell.rpm);
        });
        const first = needed && map ? partLoadFirst(full, ro => vanosMapTarget(map, cell.rpm, ro)) : null;
        setDraft(prev => ({
            id: (prev?.id ?? 0) + 1, plan: first ?? full, rpm: cell.rpm, partLoadRo: first?.ro ?? null,
            leftOut: [...(full.leftOut ?? []), ...(first?.leftOut ?? [])],
        }));
    };

    // ---- DIFFERENCE -------------------------------------------------------------------------
    const [diff, setDiff] = useState<DiffState>({ layer: 've', pair: 'simBase', sel: NO_SEL });
    const actual: ActualPoint[] = useMemo(() => (est ? actualPoints(est, compared) : []), [est, compared]);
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
        v1, sim, fill, testFill, matches, elsewhere, earlier, stepsVsSim, settings, setting, tables,
        map, setMap, view, mapView,
        ftCell: cellIndex, setFtCell, held, compared, draft, takePlan,
        diff, setDiff, actual, diffView,
    };
}

export type VanosTabs = ReturnType<typeof useVanosTabs>;
