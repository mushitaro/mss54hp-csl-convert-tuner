/**
 * What a WRITE will carry, made ready by voice (Motion design §3.9.1, §3.9.4, §3.9.5; owner,
 * 2026-12-23: the assistant proposes, the driver says yes, the app makes it ready and shows the
 * WRITE screen).
 *
 *   wot_th / patch   a PATCH switch turned on
 *   vanos            the cells where the car measured more air, with the ALPHA-N values of the
 *                    same range (lib/vanos/writePick.ts picks; CHANGE plans and checks)
 *   alpha_n          the ALPHA-N correction this session's record derived
 *
 * Every one of them only sets what the screen's own switches set, and only with `confirmed: true`
 * after the driver's yes. NONE of them writes: the write is a person's press on the screen, and
 * there is no method here that could reach it. `adaptationsReset` is the other thing the flow has
 * the assistant do after a write and the key cycle: the screen's RESET ADAPT, on the driver's yes.
 */
import { camsToWrite, type WriteCell } from '@/lib/vanos/writePick';
import type { ChangePlan } from '@/lib/vanos/change';
import type { AdaptationSnapshot } from '@/ported/ds2-tool/adaptationBlocks';

export type PatchId = 'patch' | 'wot_th';

/** The page's switches, as the bridge reaches them (TabFacade `writePrep`). */
export interface WritePrepBridge {
    /** The PATCH switches: on in the app (the next WRITE carries it), in the car, and whether a
     *  record of this session's mode asks for it first. */
    patches(): { id: PatchId; /** The manifest's name, when it is not the id's own. */ name?: string; on: boolean; inCar: boolean; needed: boolean }[];
    setPatchOn(id: PatchId): void;
    /** The ALPHA-N correction derived from this session's record: the cells it changes and whether
     *  its WRITE row is on. Null when no record has derived one. */
    alphaN(): { cells: number; on: boolean } | null;
    setAlphaNOn(): void;
    /** Brings the WRITE ring forward (the navi's hub). */
    showWrite(): void;
    /** Why the adaptations cannot be reset now, or null. */
    resetRefusal?(): string | null;
    /** RESET ADAPT, as the screen's dialog does it: reads, clears, reads back, and files the record
     *  with the session. Null when the exchange failed. The VANOS adaptations are not among what it
     *  clears (AdaptationResetDialog). */
    resetAdaptations?(): Promise<Pick<AdaptationSnapshot, 'readings'> | null>;
}

/** CHANGE as the bridge reaches it (VanosBridge `change`). */
export interface VanosChangeBridge {
    /** The test's cells as the next write takes them (useVanosChange `writeCells`): the list the
     *  DIFFERENCE screen shows. */
    list(): WriteCell[];
    /** Makes the plan the list's `ok` cells of one cam (useVanosChange `takeWriteCells`). */
    take(cam: 'intake' | 'exhaust'): number;
    plan(): ChangePlan | null;
    armable(): boolean;
    armed(): boolean;
    setArmed(on: boolean): void;
}

const CAM_JA = { intake: '吸気', exhaust: '排気' } as const;
const PATCH_JA: Record<PatchId, string> = { patch: 'PATCH', wot_th: 'WOT TH' };
const PRESS = '書き込むときは、WRITE を押してください。';
const NOT_YET = 'Nothing was changed. Read `ask` aloud; on the driver\'s yes call again with confirmed: true.';
/** The page re-renders before the plan made from new rows can be read. */
const settle = () => new Promise<void>(r => setTimeout(r, 0));

export interface PrepareWriteArgs { what?: string; cam?: string; confirmed?: boolean }

/** `change`: CHANGE as the page holds it at the moment of asking — asked again after rows were
 *  added, because the plan made from them exists only once the page has rendered again. */
export async function prepareWrite(w: WritePrepBridge | null, change: () => VanosChangeBridge | null, args: PrepareWriteArgs): Promise<Record<string, unknown>> {
    if (!w) throw new Error('This build cannot make a write ready for the assistant.');
    const what = args.what ?? '';
    const yes = args.confirmed === true;

    if (what === 'wot_th' || what === 'patch') {
        const p = w.patches().find(x => x.id === what);
        if (!p) throw new Error(`No PATCH switch "${what}" on this screen.`);
        const name = p.name ?? PATCH_JA[what];
        if (p.inCar) return { prepared: false, said: `${name} は、もう車に入っています。`, inCar: true };
        if (!yes) {
            return {
                prepared: false, what, on: p.on, inCar: false, needed: p.needed,
                ask: p.on ? `${name} はオンにしてあります。まだ車には書き込んでいません。WRITE の画面を出しますか` : `${name} は、いまオフです。オンにしますか`,
                next: NOT_YET,
            };
        }
        if (!p.on) w.setPatchOn(what);
        w.showWrite();
        return { prepared: true, what, said: `${name} をオンにして、WRITE の画面を出しました。${PRESS}`, wrote: false };
    }

    if (what === 'vanos') {
        const c = change();
        if (!c) throw new Error('No VANOS session is open, or this build cannot plan a VANOS write.');
        if (args.cam !== undefined && args.cam !== 'intake' && args.cam !== 'exhaust') throw new Error('cam is intake or exhaust.');
        const list = c.list();
        const cams = camsToWrite(list);
        const cam = (args.cam as 'intake' | 'exhaust' | undefined) ?? cams[0];
        const picked = cam ? list.filter(x => x.ok && x.cam === cam) : [];
        if (!cam || !picked.length) {
            const own = list.filter(x => !args.cam || x.cam === args.cam);
            return {
                prepared: false,
                said: own.length ? '書き込めるセルがありません。測定回数が足りているセルで、空気量が増え、シミュレーションと同じ向きだったものだけを書き込みます。'
                    : 'まだ測定の結果がありません。',
                notWritable: own.filter(x => !x.ok).slice(0, 8).map(x => ({ cam: x.cam, rpm: x.rpm, ro: x.ro, why: x.why })),
            };
        }
        const cells = picked.map(x => ({ rpm: x.rpm, ro: x.ro, angleDeg: x.angle, airPct: Math.round(x.airPct! * 10) / 10, measuredTimes: x.runs }));
        const others = cams.filter(x => x !== cam);
        if (!yes) {
            return {
                prepared: false, what, cam, cells,
                ask: `${CAM_JA[cam]}の ${picked.length} セルで、空気量が増えました。DME に書き込むデータを用意しますか`,
                next: NOT_YET,
            };
        }
        c.take(cam);
        await settle();
        const made = change();
        const plan = made?.plan() ?? null;
        if (!made || !plan || !made.armable()) {
            return { prepared: false, said: '書き込むデータを用意できませんでした。画面の DIFFERENCE で、理由を確かめてください。', refused: plan?.refused ?? [] };
        }
        made.setArmed(true);
        await settle();
        w.showWrite();
        return {
            prepared: true, what, cam, cells, tableCells: plan.cells.length,
            said: `${CAM_JA[cam]} ${picked.length} セルと、同じ範囲の ALPHA-N を用意しました。${PRESS}`
                // The other cam's results were measured on the tables this write replaces: the write
                // rule does not take them afterwards (writeGate: measured on another table).
                + (others.length ? `${others.map(x => CAM_JA[x]).join('と')}カムにも測定の結果がありますが、一緒には書き込めません。${others.map(x => CAM_JA[x]).join('と')}カムは、この書き込みのあとに、もう一度測定してから書き込みます。` : ''),
            wrote: false,
        };
    }

    if (what === 'alpha_n') {
        const a = w.alphaN();
        if (!a || !a.cells) return { prepared: false, said: 'ALPHA-N の補正にできる走行データが、まだありません。書き込んだあとに走って記録してから、用意します。' };
        if (!yes) return { prepared: false, what, cells: a.cells, on: a.on, ask: `残っている燃料のずれを直す、ALPHA-N の補正（${a.cells} セル）を用意しますか`, next: NOT_YET };
        if (!a.on) w.setAlphaNOn();
        w.showWrite();
        return { prepared: true, what, cells: a.cells, said: `ALPHA-N の補正を用意して、WRITE の画面を出しました。${PRESS}`, wrote: false };
    }
    throw new Error('what is one of: wot_th, patch, vanos, alpha_n.');
}

/** RESET ADAPT by voice: after the write and the key cycle, on the driver's yes. */
export async function adaptationsReset(w: WritePrepBridge | null, args: { confirmed?: boolean }): Promise<Record<string, unknown>> {
    if (!w?.resetAdaptations || !w.resetRefusal) throw new Error('This build cannot reset the adaptations for the assistant.');
    const refused = w.resetRefusal();
    if (refused) throw new Error(refused);
    if (args.confirmed !== true) {
        return { reset: false, ask: '学習値をリセットしますか', next: 'Nothing was sent. On the driver\'s yes call again with confirmed: true.' };
    }
    const snap = await w.resetAdaptations();
    if (!snap) return { reset: false, said: '学習値をリセットできませんでした。接続を確かめてください。' };
    const cleared = snap.readings.filter(r => r.clearedByTuneReset !== false);
    const left = cleared.filter(r => r.value !== null && r.value !== r.cleared);
    if (left.length) return { reset: false, said: `リセットを送りましたが、${left.length} 項目が消えていません。画面の RESET ADAPT で確かめてください。`, notCleared: left.map(r => r.symbol) };
    return { reset: true, said: '学習値をリセットし、消えたことを読んで確かめました。', items: cleared.length, note: 'The VANOS adaptations are not among them: they are cleared once, before the parked cam test.' };
}
