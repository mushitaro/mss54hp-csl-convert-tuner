'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ListPlus, RotateCcw } from 'lucide-react';
import { useDialogLang } from '@/hooks/useDialogLang';
import type { CamTest } from '@/hooks/useCamTest';
import type { VanosChange as Change } from '@/hooks/useVanosChange';
import type { CheckPoint, CheckProblem, CheckResult } from '@/lib/vanos/change';
import { checkLine, checkSamples, readCheckPoints, type CheckReading } from '@/lib/vanos/checkAt';
import type { VanosRunInput } from '@/lib/vanos/baseline';
import { readExcluded } from '@/lib/vanos/excluded';
import type { StepRatio } from '@/lib/vanos/stepResult';
import type { GateSim, WriteGate } from '@/lib/vanos/writeGate';

/**
 * CHANGE — step 2 of the VANOS work (Motion design §3.6; M6).
 *
 * Builds the plan the next write carries: the VANOS cells the cam test compared, each at the nearest
 * breakpoint, and the kf_rf_soll cells their change reaches at the air ratio the car measured. When
 * the session's simulation puts a map on other breakpoints, the plan is on them (a checkbox takes
 * it back to the car's) and the write rebuilds that table on them, axes and values together. It
 * goes on the write as ONE manifest row (VANOS), and the page checks the built bytes against the
 * plan before the device is touched; this panel shows that check. Writing is a person's press on
 * the hub, as every write is.
 *
 * What may be added is the design's rule for a write (lib/vanos/writeGate.ts): each result says
 * here whether it may, and why not. A row's angle and ratio are the car's result and are not typed
 * over; a hand change of a VANOS cell is a CALIBRATION edit.
 */

const LABEL = 'text-[10px] font-bold tracking-widest uppercase';

const TEXT = {
    en: {
        title: 'CHANGE',
        what: 'Write only the angles the cam test compared, into the VANOS cell nearest where each was held, with the fuel table (kf_rf_soll) multiplied by the air ratio the car measured in every cell that change reaches. One manifest row, VANOS, carries both: off is both off.',
        rule: 'A result may be added when the same angles were compared at the same place twice or more and the runs agree, both banks moved the same way, and (where there is a simulation) the car matched it, was larger in the same direction, or lies between the two models. A value read from a full-load acceleration is not written.',
        canAdd: (n: number, r: number) => `May be written (mean of ${n} runs: ${r.toFixed(3)})`,
        axesOn: 'Write on the simulation\'s axes',
        axesWhat: 'The axis and the values are written together, as one table rebuilt on the new axis: each cell is the car\'s map read where the DME would read it, then the angles of the plan go in. Taking this off puts the plan back on the car\'s axes (the plan empties).',
        shift: 'Rebuilding alone moves the DME\'s target here (kf_rf_soll does not follow it):',
        results: 'CAM TEST RESULTS',
        noResults: 'No held step yet in this page.',
        add: 'Add to the plan',
        plan: 'PLAN',
        empty: 'Nothing planned.',
        cam: 'Cam', cell: 'Cell (rpm × RO %)', angle: '°KW', ratio: 'Air ratio', why: 'From', remove: 'Remove',
        intake: 'Intake', exhaust: 'Exhaust',
        cells: (v: number, r: number) => `${v} VANOS cell(s), ${r} kf_rf_soll cell(s) change.`,
        refused: 'Not writable until fixed:',
        arm: 'On the next write (manifest row VANOS)',
        checkOk: (n: number, axes: number) => `Checked against a dry build: exactly the ${n} planned cells${axes ? ` and ${axes} axis run(s)` : ''} change, nothing else in the three tables.`,
        checkBad: 'The dry build does not match the plan; the write will stop before the device:',
        restoreTitle: 'GO BACK',
        before: 'Before the test',
        previous: 'One before',
        notYet: 'not recorded yet',
        planBack: 'Plan going back',
        cancel: 'Back to the change plan',
        markBefore: 'Use the loaded BIN as "before the test"',
        restoring: (w: string) => `The plan is now: go back to "${w}". Same build, same check.`,
        noCar: 'Open a session first: what to go back to is kept per car.',
        fromWrite: 'taken at the first VANOS write', fromMarked: 'chosen by hand from a loaded BIN',
        stock: '"CSL 0401 reference" is RESTORE VE on the hub; it does not hold the VANOS maps.',
        after: 'After the write: turn the ignition off and on, read back and compare, then reset the adaptations with RESET ADAPT (the DME learned on the old maps).',
        checkPlan: 'Drive to these points and hold each, before the write and again after it. They are half-way to the next breakpoint: the cam moves part of the way, and the fuel follows a straight line, which the air need not follow. The cell was measured; these points were not. Driven before the write, the λ there is kept with the write, and the next session shows before → after:',
        checkAfter: (at: string) => `Points the write of ${at} asked to drive to:`,
        share: (p: number) => `the cam moves ${p} % of the cell's change`,
    },
    ja: {
        title: 'CHANGE',
        what: 'カム角を指令して比べ終えた角度だけを、それを試した所にいちばん近い VANOS のセルへ書き、その変更が届く燃料の表（kf_rf_soll）のセルを、車で測った空気量の比で掛けます。マニフェストの VANOS の行で、両方を一緒に書きます。行を外すと、両方とも書きません。',
        rule: '案に入れられるのは、同じ所を同じ角度で 2 回以上比べて結果がそろい、左右のバンクが同じ向きに動き、シミュレーションがある所では「合った」「実車の方が同じ向きに大きい」「二つのモデルの間」のどれかになった結果です。全開の加速から読んだ値は書きません。',
        canAdd: (n: number, r: number) => `書けます（${n} 回の平均：${r.toFixed(3)}）`,
        axesOn: 'シミュレーションの軸で書く',
        axesWhat: '軸と値をまとめて、一つの表として作り直して書きます。新しい軸の上の各セルは、いまのマップを DME が読むのと同じ読み方で読んだ値にし、そこへ案の角度を入れます。外すと、車のいまの軸の案に戻ります（案は空になります）。',
        shift: '軸を作り直すだけで、DME の目標角がここで変わります（kf_rf_soll はこの分を追いません）：',
        results: 'カム角を比べた結果',
        noResults: 'このページでは、比べ終えたステップがまだありません。',
        add: '案に入れる',
        plan: '案',
        empty: '案はまだ空です。',
        cam: 'カム', cell: 'セル（回転数 × RO %）', angle: '°KW', ratio: '空気量の比', why: '出所', remove: '外す',
        intake: '吸気', exhaust: '排気',
        cells: (v: number, r: number) => `VANOS のセル ${v} 個、kf_rf_soll のセル ${r} 個が変わります。`,
        refused: '直すまで書けません：',
        arm: '次の書き込みに載せる（マニフェストの VANOS の行）',
        checkOk: (n: number, axes: number) => `組み立てを試して照合しました：予定の ${n} セル${axes ? `と軸 ${axes} 本` : ''}だけが変わり、三つの表のほかは何も変わりません。`,
        checkBad: '試しに組み立てたバイトが案と合いません。書き込みは機器に触る前に止まります：',
        restoreTitle: '戻す',
        before: '試験の前',
        previous: '一つ前',
        notYet: 'まだ記録がない',
        planBack: '戻す案を作る',
        cancel: '変更の案に戻る',
        markBefore: 'いま読んでいる BIN を「試験の前」にする',
        restoring: (w: string) => `いまの案は「${w}」へ戻すことです。同じ組み立てと同じ照合を通ります。`,
        noCar: '先にセッションを開いてください。戻す先は、車ごとに残しています。',
        fromWrite: '最初の VANOS の書き込みの前', fromMarked: '読んでいた BIN から手で選んだもの',
        stock: '「CSL 0401 の基準」はハブの RESTORE VE です。VANOS マップは含みません。',
        after: '書いたあと：キーを一度 OFF にして ON に戻し、読み出して照合し、RESET ADAPT で学習値をリセットします（DME は前のマップで学習しています）。',
        checkPlan: '次の点を通るように走ってください。書く前に一度、書いたあとにもう一度です。隣の点との中間で、カムは変化の一部だけ動き、燃料は隣の点から直線で補間した値になります。実車の空気量がその直線どおりとは限りません。セルそのものは測りましたが、これらの点はまだ測っていません。書く前に走っておくと、そこの λ を書き込みと一緒に残し、次のセッションで「書く前 → 書いたあと」を並べます：',
        checkAfter: (at: string) => `${at} の書き込みで確かめる点：`,
        share: (p: number) => `カムがセルの変化の ${p} % だけ動く所`,
    },
} as const;

function problemText(p: CheckProblem, ja: boolean): string {
    switch (p.kind) {
        case 'notPlanned':
            return ja
                ? `${p.cell.table}[${p.cell.row}][${p.cell.col}]（0x${p.cell.address.toString(16).toUpperCase()}）が予定の ${p.cell.after} ではなく ${p.found}`
                : `${p.cell.table}[${p.cell.row}][${p.cell.col}] (0x${p.cell.address.toString(16).toUpperCase()}) holds ${p.found}, planned ${p.cell.after}`;
        case 'unplannedChange':
            return ja
                ? `${p.table} の 0x${p.address.toString(16).toUpperCase()} が予定に無いのに ${p.before} → ${p.found}`
                : `${p.table} 0x${p.address.toString(16).toUpperCase()} changed outside the plan, ${p.before} → ${p.found}`;
        case 'axisNotPlanned':
            return ja
                ? `${p.axis.table} の${p.axis.axis === 'x' ? '回転数' : '開度'}の軸（0x${p.axis.address.toString(16).toUpperCase()}）が予定の ${p.axis.after.join(' ')} ではなく ${p.found.join(' ')}`
                : `${p.axis.table} ${p.axis.axis === 'x' ? 'rpm' : 'AQ_REL'} axis (0x${p.axis.address.toString(16).toUpperCase()}) holds ${p.found.join(' ')}, planned ${p.axis.after.join(' ')}`;
        case 'baseMoved':
            return ja ? '案を作ったあとで、元の BIN の三つの表が変わった（案を作り直す）' : 'The three tables changed since the plan was made (make it again)';
        case 'skipped':
            return ja ? `${p.name} の編集が適用されなかった（${p.reason}）` : `${p.name} was skipped (${p.reason})`;
    }
}

interface Props {
    change: Change;
    cam: CamTest;
    /** The page's dry build checked against the plan; null when the row is not armed. Polled. */
    dryCheck: () => CheckResult | null;
    /** Why the row cannot be armed, when something else holds it (a CALIBRATION edit on a VANOS map). */
    lockReason: string | null;
    /** The open session and its runs: what λ read at the points the last write asked to drive to (D12). */
    sessionId: string | null;
    loadRuns: (() => Promise<VanosRunInput[]>) | null;
    /** The simulation the write rule compares with: RESULT's cells and steps (useVanosTabs). */
    sim: () => GateSim | null;
}

export default function VanosChange({ change, cam, dryCheck, lockReason, sessionId, loadRuns, sim }: Props) {
    const lang = useDialogLang();
    const ja = lang === 'ja';
    const t = TEXT[ja ? 'ja' : 'en'];
    const [results, setResults] = useState<{ step: StepRatio; gate: WriteGate }[]>([]);
    const [restoreMsg, setRestoreMsg] = useState<string | null>(null);
    const [check, setCheck] = useState<CheckResult | null>(null);
    // The page hands new closures every render (it renders on every sample while logging), so the
    // poll reads the latest ones through a ref instead of restarting its timer each time.
    // Only steps measured on the table the plan is made on: a ratio from before a write is against
    // the old table, and would be applied twice.
    const read = () => {
        const all = cam.stepResults();
        const s = sim();
        return change.usable(all).map(step => ({ step, gate: change.gateOf(step, all, s) }));
    };
    const poll = useRef({ results: read, dryCheck });
    useEffect(() => { poll.current = { results: read, dryCheck }; });
    useEffect(() => {
        const id = setInterval(() => { setResults(poll.current.results()); setCheck(poll.current.dryCheck()); }, 1000);
        return () => clearInterval(id);
    }, []);
    // After a write: λ at the points it named, from the session's runs, read again every few seconds
    // while the drive goes on (the same reading tuner_vanos_coverage gives the assistant).
    const after = change.checkAfterWrite;
    const [readings, setReadings] = useState<CheckReading[] | null>(null);
    useEffect(() => {
        if (!after) return;
        let live = true;
        const read = async () => {
            // The runs left out on BASELINE stay out here too, as they do for the assistant.
            const samples = checkSamples(loadRuns ? await loadRuns() : [], readExcluded(sessionId));
            if (live) setReadings(readCheckPoints(after.points, samples));
        };
        void read();
        const id = setInterval(() => void read(), 5000);
        return () => { live = false; clearInterval(id); };
    }, [after, loadRuns, sessionId]);
    const pointAt = (p: CheckPoint) => {
        const at = `${p.rpm.toLocaleString('en-US')} rpm・RO ${p.ro} %`;
        const share = t.share(Math.round(p.share * 100));
        return ja ? `${at}（${share}）` : `${at} (${share})`;
    };

    // On the axes the plan is on, which are the simulation's when it uses them.
    const cellLabel = (c: 'intake' | 'exhaust', row: number, col: number) => {
        const m = change.axesOf(c);
        return m ? `${m.rpm[col]} × ${m.ro[row].toFixed(1)}` : `[${row}][${col}]`;
    };
    const plan = change.plan;
    const vCells = plan?.cells.filter(c => c.table !== 'kf_rf_soll').length ?? 0;
    const rCells = plan?.cells.filter(c => c.table === 'kf_rf_soll').length ?? 0;
    const restoreName = change.restore === 'beforeTest' ? t.before : change.restore === 'previous' ? t.previous : null;

    return (
        <section className="space-y-3 rounded bg-slate-900 p-3">
            <div className={`${LABEL} text-slate-500`}>2. {t.title}</div>
            <p className="text-[11px] leading-relaxed text-slate-400">{t.what}</p>

            <div className="space-y-1">
                <div className={`${LABEL} text-slate-500`}>{t.results}</div>
                {results.length === 0 && <p className="text-[11px] text-slate-500">{t.noResults}</p>}
                <p className="text-[11px] leading-relaxed text-slate-500">{t.rule}</p>
                {results.map(({ step: r, gate }, i) => (
                    <div key={`${r.n}:${i}`} className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                        <span className="font-mono">#{r.n}</span>
                        <span>{t.intake} <span className="font-mono">{r.intake ?? '—'}</span> / {t.exhaust} <span className="font-mono">{r.exhaust ?? '—'}</span></span>
                        <span className="font-mono">{r.rpm === null ? '—' : Math.round(r.rpm)} rpm, RO {r.ro === null ? '—' : r.ro.toFixed(1)}</span>
                        <span className={r.ratio === null ? 'text-amber-400' : 'font-mono text-emerald-300'}>
                            {r.ratio === null ? r.missing : `${t.ratio} ${r.ratio.toFixed(3)}${r.pull && r.pull.loPct !== null && r.pull.hiPct !== null ? ` (${r.pull.loPct.toFixed(1)} … ${r.pull.hiPct.toFixed(1)} %)` : ''} (n ${r.heldN}/${r.baseN})`}
                        </span>
                        <button type="button" disabled={!gate.ok || !!change.restore}
                            className={`${LABEL} flex items-center gap-1 text-blue-400 hover:text-blue-300 disabled:opacity-30 max-[899px]:min-h-[40px]`}
                            onClick={() => { change.addFromStep(r, cam.stepResults(), sim()); }}><ListPlus className="w-3 h-3" />{t.add}</button>
                        <span className={`basis-full ${gate.ok ? 'text-emerald-400' : 'text-slate-500'}`}>{gate.ok && gate.ratio !== null ? t.canAdd(gate.runs, gate.ratio) : gate.why}</span>
                    </div>
                ))}
            </div>

            {change.offered && !restoreName && (
                <div className="space-y-1">
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-200">
                        <input type="checkbox" checked={change.onOffered} onChange={e => change.setOfferedAxesOn(e.target.checked)} />
                        {t.axesOn}
                    </label>
                    <p className="text-[11px] text-slate-300">{change.offered.label}</p>
                    <p className="text-[11px] leading-relaxed text-slate-500">{t.axesWhat}</p>
                </div>
            )}

            <div className="space-y-1">
                <div className={`${LABEL} text-slate-500`}>{t.plan}</div>
                {restoreName && <p className="text-[11px] text-amber-300">{t.restoring(restoreName)}</p>}
                {restoreName && change.restoreNote && <p className="text-[11px] text-amber-300">{change.restoreNote}</p>}
                {!restoreName && change.rows.length === 0 && <p className="text-[11px] text-slate-500">{t.empty}</p>}
                {!restoreName && change.rows.length > 0 && (
                    <table className="w-full text-[11px]">
                        <thead>
                            <tr className="text-left text-slate-500">
                                <th className="font-normal">{t.cam}</th><th className="font-normal">{t.cell}</th><th className="font-normal">{t.angle}</th>
                                <th className="font-normal">{t.ratio}</th><th className="font-normal">{t.why}</th><th />
                            </tr>
                        </thead>
                        <tbody>
                            {change.rows.map(r => (
                                <tr key={r.id} className="text-slate-300">
                                    <td>{r.cam === 'intake' ? t.intake : t.exhaust}</td>
                                    <td className="font-mono">{cellLabel(r.cam, r.row, r.col)}</td>
                                    <td className="font-mono">{r.degKw}</td>
                                    <td className="font-mono">{r.ratio === null ? '—' : r.ratio.toFixed(3)}</td>
                                    <td className="text-slate-500">{r.why}</td>
                                    <td><button type="button" className="text-[10px] text-slate-500 hover:text-red-400 max-[899px]:min-h-[40px] max-[899px]:min-w-[40px]" onClick={() => change.removeRow(r.id)}>{t.remove}</button></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
                {plan && <p className="text-[11px] text-slate-300">{t.cells(vCells, rCells)}</p>}
                {plan && plan.axisShift.length > 0 && (
                    <p className="text-[11px] text-amber-300">
                        {t.shift} {plan.axisShift.map(s => `${s.table} ${s.rpm.toLocaleString('en-US')} rpm ${ja ? '最大' : 'up to'} ${s.maxDeg}°`).join('、')}
                    </p>
                )}
                {plan && plan.checkAt.length > 0 && (
                    <div className="text-[11px] text-slate-300">
                        {t.checkPlan}
                        <ul className="ml-4 list-disc font-mono">{plan.checkAt.map((p, i) => <li key={i}>{pointAt(p)}</li>)}</ul>
                    </div>
                )}
                {plan && plan.refused.length > 0 && (
                    <div className="text-[11px] text-amber-400">
                        {t.refused}
                        <ul className="ml-4 list-disc">{plan.refused.map((r, i) => <li key={i}>{r.what}：{r.why}</li>)}</ul>
                    </div>
                )}
                <label className="flex items-center gap-1.5 text-[11px] text-slate-200">
                    <input type="checkbox" disabled={!change.armable || !!lockReason} checked={change.armed} onChange={e => change.setArmed(e.target.checked)} />
                    {t.arm}
                </label>
                {lockReason && <p className="text-[11px] text-amber-400">{lockReason}</p>}
                {check && (check.ok
                    ? <p className="text-[11px] text-emerald-400">{t.checkOk(plan?.cells.length ?? 0, plan?.axes.length ?? 0)}</p>
                    : (
                        <div className="text-[11px] text-red-400">
                            {t.checkBad}
                            <ul className="ml-4 list-disc">{check.problems.slice(0, 8).map((p, i) => <li key={i}>{problemText(p, ja)}</li>)}</ul>
                        </div>
                    ))}
                <p className="text-[11px] text-slate-500">{t.after}</p>
            </div>

            {after && (
                <div className="space-y-1 border-t border-slate-800 pt-2 text-[11px] text-slate-300">
                    {t.checkAfter(after.at.slice(0, 16).replace('T', ' '))}
                    <ul className="ml-4 list-disc font-mono">
                        {(readings?.length === after.points.length ? readings : after.points.map(p => ({ ...p, n: 0, lambda: null }))).map((r, i) => <li key={i}>{checkLine(r, ja)}</li>)}
                    </ul>
                </div>
            )}

            <div className="space-y-1 border-t border-slate-800 pt-2">
                <div className={`${LABEL} text-slate-500`}>{t.restoreTitle}</div>
                {!change.hasCar && <p className="text-[11px] text-amber-400">{t.noCar}</p>}
                {([['beforeTest', t.before, change.beforeTest?.at], ['previous', t.previous, change.history.at(-1)?.at]] as const).map(([key, name, at]) => (
                    <div key={key} className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                        <span>{name}：<span className="font-mono">{at ? at.slice(0, 16).replace('T', ' ') : t.notYet}</span>
                            {key === 'beforeTest' && at && change.beforeTest?.from ? `（${change.beforeTest.from === 'write' ? t.fromWrite : t.fromMarked}）` : ''}</span>
                        <button type="button" disabled={!at}
                            className={`${LABEL} flex items-center gap-1 text-blue-400 hover:text-blue-300 disabled:opacity-30 max-[899px]:min-h-[40px]`}
                            onClick={() => setRestoreMsg(change.planRestore(key))}><RotateCcw className="w-3 h-3" />{t.planBack}</button>
                    </div>
                ))}
                {restoreMsg && <p className="text-[11px] text-amber-400">{restoreMsg}</p>}
                <div className="flex flex-wrap items-center gap-3">
                    {change.restore && <button type="button" className={`${LABEL} text-slate-400 hover:text-slate-200 max-[899px]:min-h-[40px]`} onClick={change.cancelRestore}>{t.cancel}</button>}
                    <button type="button" disabled={!change.hasCar} className={`${LABEL} text-left text-slate-400 hover:text-slate-200 disabled:opacity-30 max-[899px]:min-h-[40px]`} onClick={change.markBeforeTest}>{t.markBefore}</button>
                </div>
                <p className="text-[11px] text-slate-500">{t.stock}</p>
            </div>
        </section>
    );
}
