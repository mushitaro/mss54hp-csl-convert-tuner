'use client';

import React, { useMemo, useState } from 'react';
import { Check, Download, Gauge, X } from 'lucide-react';
import { useDialogLang } from '@/hooks/useDialogLang';
import { expectedHz, LOG_PROFILES } from '@/lib/log-engine/logProfile';
import { baseMatches, checkBase, type TableCheck, type VanosEstimate } from '@/lib/vanos/estimate';
import { forCarImage, type SessionEstimate } from '@/lib/vanos/notebookEstimate';
import VanosBaseline, { type VanosRunInput } from './VanosBaseline';
import VanosCamTest from './VanosCamTest';
import VanosChange from './VanosChange';
import VanosResult from './VanosResult';
import VanosStudy from './VanosStudy';
import type { CamPlan } from '@/lib/vanos/camController';
import type { CamTest } from '@/hooks/useCamTest';
import type { VanosChange as Change } from '@/hooks/useVanosChange';
import type { CheckResult } from '@/lib/vanos/change';

/**
 * VANOS — the cam work (Motion design 0.7 §4, OpenWAM `CSL_Simulator/docs/MOTION_DESIGN.md`).
 *
 * Four steps, in the order the drive takes them:
 *
 *   BASELINE  drive the usual road; see where the car can be held and how many samples each cell got
 *   CAM TEST  hold a cell, move the cams to the angles the estimate names, compare the air
 *   CHANGE    write the two VANOS maps and kf_rf_soll together, as one write
 *   RESULT    the VE run on the new binary settles it (step 3 runs in the VE mode)
 *
 * M1 was the shell: the mode, its record and this tab, and the estimate file read and checked against
 * the loaded binary. M2 fills BASELINE (VanosBaseline), M5 CAM TEST (VanosCamTest), M6 CHANGE
 * (VanosChange) and RESULT (VanosResult). Where a step has no number yet it says what it is
 * waiting for; none of them invents one.
 *
 * The estimates are the session's: the PC computes them from the session's car image and adds them
 * to its notebook (lib/vanos/notebookEstimate.ts), so this tab never asks for a file and never asks
 * which session one belongs to (operator, 2026-12-18). The newest one computed on this session's car
 * image is used: a version 1 for BASELINE / RESULT, a version 2 (VanosStudy) for a calculated
 * proposal to look at — it may sit on breakpoints the car does not have, so it never reaches CHANGE —
 * and a step-1 test it hands to CAM TEST's plan editor. A session with no BIN shows READ first: the
 * estimate is computed from the BIN read off the car.
 */

const LABEL = 'text-[10px] font-bold tracking-widest uppercase';

export interface LoadedEstimate {
    /** How the screen names it: "第 3 版" and its title. */
    fileName: string;
    /** sha256 of the file, so "which estimate was this" has one answer. */
    fileSha256: string;
    estimate: VanosEstimate;
}

/** The newest version 1 computed on this car image, in the shape BASELINE and RESULT read. */
export function loadedV1(list: readonly SessionEstimate[], carSha256: string | null): LoadedEstimate | null {
    const e = forCarImage(list, carSha256).find(x => x.kind === 'v1');
    return e && e.kind === 'v1' ? { fileName: `v${e.version} ${e.title}`, fileSha256: e.sha256, estimate: e.estimate } : null;
}

const TEXT = {
    en: {
        intro: 'Find out whether moving the cams gives this car more air where the VE map dips, and if it does, write the VANOS maps and kf_rf_soll together. The calculation runs on the PC, from this session\'s BIN; its estimate arrives in this session\'s notebook.',
        practice: 'PRACTICE: the samples are made up. Good for rehearsing the drive, meaningless about the cams.',
        estimate: 'ESTIMATE',
        none: 'No estimate in this session yet. The PC computes one from this session\'s BIN and adds it to the notebook; the tab takes it in when the session is opened or synced. The steps that compare against one wait for it.',
        noBinTitle: 'This session has no BIN yet.',
        noBin: 'An estimate is computed from the session\'s BIN. Connect the cable and read the BIN off the car (READ); then SYNC, and the PC computes from it.',
        read: 'READ the BIN off the car',
        readNeedsLink: 'Connect the cable first.',
        invalid: 'An estimate in the notebook cannot be read:',
        version: 'version',
        made: 'made',
        from: 'computed from',
        carried: 'carried from the finished session',
        onThisCar: 'computed on this session\'s car image',
        otherCar: 'computed on another car image (not used)',
        pending: 'step estimates still to compute',
        matches: 'The tables it was computed on are the ones in the loaded binary.',
        differs: 'The loaded binary is not the one this estimate was computed on. Its angles and fill describe other bytes.',
        axes: 'breakpoints differ',
        bytes: 'bytes differ',
        outside: 'outside the image',
        same: 'same',
    },
    ja: {
        intro: 'カムを動かすと、VE マップの谷のセルで空気が増えるかを確かめ、増えるなら VANOS マップと kf_rf_soll を一緒に書きます。計算は PC で、このセッションの BIN から行います。見積もりは、このセッションの実験ノートに届きます。',
        practice: 'PRACTICE：サンプルは作り物です。走り方の練習用で、カムについては何も分かりません。',
        estimate: '見積もり',
        none: 'このセッションには、まだ見積もりがありません。PC がこのセッションの BIN から計算して実験ノートに足すと、セッションを開いたときと SYNC のときに取り込みます。見積もりと比べる手順は、それを待ちます。',
        noBinTitle: 'このセッションには、まだ BIN がありません。',
        noBin: '見積もりは、セッションの BIN から計算します。ケーブルをつないで、現車から BIN を読んでください（READ）。SYNC すると、PC がその BIN から計算します。',
        read: '現車から BIN を読む',
        readNeedsLink: '先にケーブルをつないでください。',
        invalid: '実験ノートの見積もりが読めません：',
        version: '版',
        made: '作成',
        from: '元にした BIN',
        carried: '確定したセッションから引き継いだ',
        onThisCar: 'このセッションの車の BIN で計算',
        otherCar: '別の BIN で計算（使わない）',
        pending: 'まだ計算していない段の見積もり',
        matches: '見積もりの計算に使ったマップは、読み込んだ BIN と同じです。',
        differs: '読み込んだ BIN は、この見積もりを計算した BIN ではありません。角度と充填は別のバイトについての話です。',
        axes: '軸が違う',
        bytes: 'バイトが違う',
        outside: 'イメージの外',
        same: '同じ',
    },
} as const;

function TableRow({ c, t }: { c: TableCheck; t: (typeof TEXT)['en'] | (typeof TEXT)['ja'] }) {
    const ok = !c.outOfImage && c.axesMatch && c.differingBytes === 0;
    const what = c.outOfImage
        ? t.outside
        : [!c.axesMatch && t.axes, c.differingBytes > 0 && `${c.differingBytes} ${t.bytes}`].filter(Boolean).join(' · ') || t.same;
    return (
        <div className="flex items-center gap-2 text-[11px]">
            {ok ? <Check className="w-3 h-3 text-emerald-400" /> : <X className="w-3 h-3 text-amber-400" />}
            <span className="font-mono text-slate-300">{c.name}</span>
            <span className={ok ? 'text-slate-500' : 'text-amber-400'}>{what}</span>
        </div>
    );
}

interface Props {
    /** The binary the page holds — the base the estimate must describe. */
    binary: ArrayBuffer | null;
    /** Every estimate in the open session's notebook (newest first), and the sha256 of its car image. */
    estimates: readonly SessionEstimate[];
    carSha256: string | null;
    /** READ off the car, when a cable is up; null when it is not (the button says so). */
    onRead: (() => void) | null;
    practice: boolean;
    /** The open session, and how to read its stored runs (BASELINE counts them). */
    sessionId: string | null;
    loadRuns: (() => Promise<VanosRunInput[]>) | null;
    /** The page's cam test (useCamTest) and whether the link up now can command the cams. */
    camTest: CamTest;
    canCommandCams: boolean;
    /** A VANOS-mode record is running. */
    recording: boolean;
    /** Step 2: the page's plan, its dry-build check, and what holds the row when something does. */
    vanosChange: Change;
    /** The page's dry build of what WRITE would send, checked against the plan (null when not armed). */
    vanosDryCheck: () => CheckResult | null;
    vanosLock: string | null;
}

export default function VanosPanel({ binary, estimates, carSha256, onRead, practice, sessionId, loadRuns, camTest, canCommandCams, recording, vanosChange, vanosDryCheck, vanosLock }: Props) {
    const lang = useDialogLang();
    const t = TEXT[lang];
    const loaded = useMemo(() => loadedV1(estimates, carSha256), [estimates, carSha256]);
    const study = useMemo(() => {
        const e = forCarImage(estimates, carSha256).find(x => x.kind === 'v2');
        return e && e.kind === 'v2' ? e : null;
    }, [estimates, carSha256]);
    const bad = estimates.filter(e => e.kind === 'bad');
    // A plan handed from the study to CAM TEST: a new id remounts the editor with it.
    const [draft, setDraft] = useState<{ id: number; plan: CamPlan } | null>(null);
    const hz = expectedHz(LOG_PROFILES.VANOS.exchanges);

    const checks = loaded && binary ? checkBase(loaded.estimate, new Uint8Array(binary)) : null;
    const id = loaded?.estimate.identity;

    return (
        <div className="space-y-5 text-slate-300">
            <div className="flex items-center justify-between">
                <h3 className={`${LABEL} flex items-center gap-1.5 text-slate-300`}>
                    <Gauge className="w-3 h-3" />VANOS
                </h3>
                <span className="text-[10px] font-mono text-slate-500" title="expected, from the exchange list">≈ {hz.toFixed(1)} Hz</span>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-400">{t.intro}</p>
            {practice && <p className="text-[11px] leading-relaxed text-amber-400">{t.practice}</p>}

            <section className="space-y-3 rounded bg-slate-900 p-3">
                <div className={`${LABEL} text-slate-500`}>{t.estimate}</div>

                {!binary && (
                    <div className="space-y-2 text-[11px]">
                        <p className="text-slate-200">{t.noBinTitle}</p>
                        <p className="leading-relaxed text-slate-400">{t.noBin}</p>
                        <button
                            type="button"
                            disabled={!onRead}
                            title={onRead ? undefined : t.readNeedsLink}
                            className={`${LABEL} flex items-center gap-1.5 text-blue-400 transition hover:text-blue-300 disabled:cursor-not-allowed disabled:text-slate-600`}
                            onClick={() => onRead?.()}
                        >
                            <Download className="w-3 h-3" />{t.read}
                        </button>
                        {!onRead && <p className="text-slate-500">{t.readNeedsLink}</p>}
                    </div>
                )}

                {bad.length > 0 && (
                    <div className="space-y-1 text-[11px] text-red-400">
                        <div>{t.invalid}</div>
                        <ul className="list-disc pl-4 font-mono text-[10px]">{bad.flatMap(b => b.kind === 'bad' ? b.errors.map(x => <li key={b.entryId + x}>v{b.version}: {x}</li>) : [])}</ul>
                    </div>
                )}

                {binary && estimates.length === 0 && <p className="text-[11px] leading-relaxed text-slate-500">{t.none}</p>}

                {estimates.filter(x => x.kind !== 'bad').length > 0 && (
                    <ul className="space-y-1 text-[11px]">
                        {estimates.filter(x => x.kind !== 'bad').map(x => (
                            <li key={x.entryId} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                                <span className="font-mono text-slate-300">v{x.version}</span>
                                <span className="text-slate-200">{x.title}</span>
                                <span className={x.base === carSha256 ? 'text-emerald-400' : 'text-slate-500'}>{x.base === carSha256 ? t.onThisCar : t.otherCar}</span>
                                {x.carriedFrom && <span className="text-slate-500">{t.carried}</span>}
                                <span className="font-mono text-[10px] text-slate-600" title={x.sha256}>{x.sha256.slice(0, 12)}</span>
                            </li>
                        ))}
                    </ul>
                )}

                {loaded && id && (
                    <div className="space-y-2">
                        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[11px]">
                            <span className="font-mono text-slate-200">{loaded.fileName}</span>
                            <span className="text-slate-500">{t.version} <span className="font-mono text-slate-300">v{id.version}</span></span>
                            <span className="text-slate-500">{t.made} <span className="font-mono text-slate-300">{id.made}</span></span>
                            <span className="font-mono text-[10px] text-slate-600" title={loaded.fileSha256}>{loaded.fileSha256.slice(0, 12)}</span>
                        </div>
                        {loaded.estimate.pending.step_estimate_runs > 0 && (
                            <p className="text-[11px] text-slate-500">
                                {t.pending}: <span className="font-mono text-slate-300">{loaded.estimate.pending.step_estimate_runs}</span>
                            </p>
                        )}
                        {!checks && <p className="text-[11px] text-slate-500">{t.noBin}</p>}
                        {checks && (
                            <div className="space-y-1">
                                <p className={`text-[11px] ${baseMatches(checks) ? 'text-emerald-400' : 'text-amber-400'}`}>
                                    {baseMatches(checks) ? t.matches : t.differs}
                                </p>
                                {checks.map(c => <TableRow key={c.name} c={c} t={t} />)}
                            </div>
                        )}
                    </div>
                )}
            </section>

            <VanosStudy binary={binary} loaded={study} cam={camTest}
                onUsePlan={plan => setDraft(prev => ({ id: (prev?.id ?? 0) + 1, plan }))} />

            <VanosBaseline sessionId={sessionId} loadRuns={loadRuns} estimate={loaded?.estimate ?? null} />

            <VanosCamTest key={draft?.id ?? 0} cam={camTest} canCommand={canCommandCams} recording={recording} initialPlan={draft?.plan ?? null} />

            <VanosChange change={vanosChange} cam={camTest} dryCheck={vanosDryCheck} lockReason={vanosLock} />

            <VanosResult cam={camTest} estimate={loaded?.estimate ?? null} />
        </div>
    );
}
