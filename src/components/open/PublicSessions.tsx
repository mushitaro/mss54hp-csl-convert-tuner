'use client';

import React, { useMemo, useState } from 'react';
import { Globe, Trash2 } from 'lucide-react';
import { DialogFrame } from '@/components/DialogFrame';
import type { DialogLang } from '@/lib/dialog-text';
import { OpenError, listPublic, readPublic, type PublicList } from '@/lib/open/openApi';
import type { Mine } from '@/lib/open/openTab';
import { secondsOf, type PublicChange, type PublicRow, type PublicSession, type Samples } from '@/lib/open/publicSession';
import { SYMPTOMS, SYMPTOM_IDS, type SymptomId } from '@/lib/open/symptoms';
import { OPEN_WORDS, channelName, channelUnit, minutes, tellingNames } from '@/lib/open/words';
import { Answers, Body, GO, PLAIN } from './OpenDialogs';

/**
 * PUBLIC SESSIONS on STARTUP: what owners published, and one of them opened to read. It asks the store
 * only when pressed, like the store panel's lists: the app itself makes no request nobody asked for.
 * Read only — another owner's session never becomes one of this device's.
 */
const title = (symptoms: readonly SymptomId[], mode: string, lang: DialogLang) => (symptoms.length ? symptoms.map(s => SYMPTOMS[s].title[lang]).join(lang === 'ja' ? '、' : ', ') : `${mode}`);
const say = (v: number) => String(Number(v.toPrecision(5)));

export const PublicSessions: React.FC<{
    lang: DialogLang;
    mine: Readonly<Record<string, Mine>>;
    /** Deletes by code, after asking; the row is taken off the list when it resolves. */
    onRemove: (code: string) => Promise<string | null>;
}> = ({ lang, mine, onRemove }) => {
    const w = OPEN_WORDS[lang];
    const [list, setList] = useState<PublicList | null>(null);
    const [symptom, setSymptom] = useState<SymptomId | null>(null);
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState<string | null>(null);
    const [opened, setOpened] = useState<PublicSession | null>(null);
    const [byCode, setByCode] = useState<string | null>(null);
    const codes = useMemo(() => new Map(Object.values(mine).flatMap(m => (m.id && m.code ? [[m.id, m.code] as const] : []))), [mine]);
    const failed = (e: unknown) => setNote(e instanceof OpenError && e.kind === 'offline' ? w.list.offline : e instanceof OpenError && e.kind === 'off' ? w.list.off : e instanceof OpenError && e.kind === 'gone' ? w.view.gone : w.list.failed);

    const load = async (next: SymptomId | null, more = false) => {
        setBusy(true); setNote(null); setSymptom(next);
        try {
            const got = await listPublic(next, more ? list?.sessions[list.sessions.length - 1]?.seq : undefined);
            setList(more && list ? { ...got, sessions: [...list.sessions, ...got.sessions] } : got);
        } catch (e) { failed(e); } finally { setBusy(false); }
    };
    const open = async (row: PublicRow) => {
        setBusy(true); setNote(null);
        try { setOpened(await readPublic(row.id)); } catch (e) { failed(e); } finally { setBusy(false); }
    };
    const remove = async (code: string) => {
        setNote(null);
        try {
            const id = await onRemove(code);
            if (id === null) return;
            setList(l => l && { ...l, total: Math.max(0, l.total - 1), sessions: l.sessions.filter(s => s.id !== id) });
            setByCode(null); setNote(w.list.deleted);
        } catch (e) {
            if (e instanceof OpenError && (e.kind === 'gone' || e.kind === 'bad_code')) setNote(w.list.badCode); else failed(e);
        }
    };
    const chips = SYMPTOM_IDS.filter(s => list?.symptoms[s] || s === symptom);
    const chip = (on: boolean) => `min-h-8 px-3 rounded text-[11px] cursor-pointer transition-colors ${on ? 'bg-blue-500/15 text-blue-300' : 'bg-slate-800 text-slate-400 hover:text-slate-200'}`;

    return (
        <section aria-labelledby="public-sessions" className="px-4 pt-8 pb-8">
            <div className="flex items-center gap-2">
                <Globe className="w-3 h-3 text-slate-300" />
                <h2 id="public-sessions" className="text-[10px] font-bold tracking-widest uppercase text-slate-300">Public sessions</h2>
                {list && <span className="font-mono text-[10px] text-slate-500">{list.total}</span>}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-400">{w.list.intro}</p>
            {!list ? (
                <button type="button" disabled={busy} onClick={() => void load(null)} className="mt-3 min-h-10 px-4 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-blue-400 cursor-pointer disabled:cursor-wait">
                    {busy ? w.list.loading : w.list.show}
                </button>
            ) : (
                <>
                    <div className="mt-4 mb-1 flex flex-wrap gap-2">
                        <button type="button" onClick={() => void load(null)} className={chip(symptom === null)}>{w.list.all}</button>
                        {chips.map(s => <button key={s} type="button" onClick={() => void load(s)} className={chip(symptom === s)}>{SYMPTOMS[s].chip[lang]}</button>)}
                    </div>
                    {list.sessions.length === 0 && <p className="py-4 text-[11px] text-slate-500">{w.list.none}</p>}
                    <ul>
                        {list.sessions.map(s => {
                            const names = tellingNames(s.measured, lang);
                            const code = codes.get(s.id);
                            return (
                                <li key={s.id} className="flex flex-wrap min-[900px]:flex-nowrap items-center gap-x-4 gap-y-1.5 py-3 border-b border-slate-800">
                                    <div className="w-full min-[900px]:w-auto min-[900px]:flex-1 min-w-0">
                                        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-slate-200">
                                            {title(s.symptoms, s.mode, lang)}
                                            {code && <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300 text-[10px] font-bold">{w.list.mine}</span>}
                                        </p>
                                        <p className="mt-1 text-[11px] text-slate-500 truncate">{names.slice(0, 5).join(' · ')}{names.length > 5 ? ` · ${w.list.others(names.length - 5)}` : ''}</p>
                                    </div>
                                    <span className={`text-[11px] whitespace-nowrap ${s.changes ? 'text-slate-300' : 'text-slate-500'}`}>{w.list.changes(s.changes)}</span>
                                    <span className="font-mono text-[11px] text-slate-400 whitespace-nowrap">{minutes(s.seconds)}</span>
                                    <span className="font-mono text-[11px] text-slate-400 whitespace-nowrap">{s.software ?? '–'}</span>
                                    <span className="font-mono text-[11px] text-slate-400 whitespace-nowrap">{s.month}</span>
                                    <span className="ml-auto min-[900px]:ml-0 min-[900px]:w-[84px] flex items-center justify-end gap-1">
                                        {code && <button type="button" onClick={() => void remove(code)} aria-label={w.list.remove} title={w.list.remove} className="p-2.5 -my-2 text-slate-600 hover:text-red-400 cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>}
                                        <button type="button" disabled={busy} onClick={() => void open(s)} className="p-2.5 -my-2 -mr-2.5 text-[10px] font-bold tracking-widest text-blue-400 hover:text-blue-300 cursor-pointer disabled:cursor-wait whitespace-nowrap">{w.list.open}</button>
                                    </span>
                                </li>
                            );
                        })}
                    </ul>
                    {list.more && <button type="button" disabled={busy} onClick={() => void load(symptom, true)} className="mt-3 py-2 text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer">{busy ? w.list.loading : w.list.more}</button>}
                    <div className="mt-4 min-h-10 flex flex-wrap items-center gap-2">
                        {byCode === null
                            ? <button type="button" onClick={() => { setByCode(''); setNote(null); }} className="py-2 text-[11px] text-slate-500 hover:text-slate-300 cursor-pointer">{w.list.byCode}</button>
                            : (
                                <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); if (byCode.trim()) void remove(byCode); }}>
                                    <input value={byCode} onChange={e => setByCode(e.target.value)} aria-label={w.list.byCode} placeholder={w.list.codeHolder} maxLength={40} autoFocus autoComplete="off" spellCheck={false}
                                        className="min-h-10 w-52 px-3 rounded bg-slate-800 text-slate-200 placeholder:text-slate-600 font-mono text-[11px] uppercase outline-none focus:ring-1 focus:ring-blue-500" />
                                    <button type="submit" className="min-h-10 px-3 text-[11px] text-red-400 hover:text-red-300 cursor-pointer">{w.list.remove}</button>
                                    <button type="button" onClick={() => setByCode(null)} className="min-h-10 px-3 text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer">{w.cancel}</button>
                                </form>
                            )}
                    </div>
                </>
            )}
            <p role="status" className="mt-2 min-h-4 text-[11px] text-slate-400">{note}</p>
            {opened && <PublicSessionDialog lang={lang} session={opened} onClose={() => setOpened(null)} />}
        </section>
    );
};

const Head: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="mt-5 text-[10px] font-bold tracking-widest text-slate-400">{children}</p>;
const Pair: React.FC<{ name: React.ReactNode; children: React.ReactNode }> = ({ name, children }) => (
    <div className="flex justify-between gap-4 py-2 border-b border-slate-800 text-slate-200"><span className="min-w-0 break-words">{name}</span><span className="font-mono shrink-0 text-right">{children}</span></div>
);
/** One value, or for a table how many cells and between what. */
const changed = (c: PublicChange, lang: DialogLang) => {
    const w = OPEN_WORDS[lang].view;
    const v = c.now.map(x => x[1]);
    const lo = v.reduce((a, b) => Math.min(a, b), Infinity);
    const hi = v.reduce((a, b) => Math.max(a, b), -Infinity);
    const units = c.units ? ` ${c.units}` : '';
    if (c.cells === 1) return `${say(v[0])}${units}`;
    return <>{w.cells(v.length, c.cells)}<br /><span className="text-slate-400">{lo === hi ? say(lo) : w.range(say(lo), say(hi))}{units}</span></>;
};

const PublicSessionDialog: React.FC<{ lang: DialogLang; session: PublicSession; onClose: () => void }> = ({ lang, session: s, onClose }) => {
    const w = OPEN_WORDS[lang];
    const [log, setLog] = useState(false);
    const plan = s.findings.filter(f => f.kind === 'plan').at(-1);
    const said = s.findings.filter(f => f.kind !== 'plan');
    return (
        <DialogFrame icon={<Globe className="w-3.5 h-3.5 text-blue-400 shrink-0" />} title={title(s.symptoms, s.mode, lang)} closeLabel={w.close} onClose={onClose}>
            <Body>
                <p className="font-mono text-[10px] text-slate-500">{[s.software, s.month, s.mode].filter(Boolean).join(' · ')}</p>
                {log ? <Logs session={s} lang={lang} /> : (
                    <>
                        <Head>{w.view.log}</Head>
                        <Pair name={w.view.drive}>{minutes(secondsOf(s))}</Pair>
                        <Head>{w.view.changes}</Head>
                        {s.changes.length === 0 && <p className="mt-2 text-slate-500">{w.view.noChanges}</p>}
                        {s.changes.map(c => <Pair key={c.name} name={<>{c.name === 'kf_rf_soll' ? w.view.ve : null} <span className={`font-mono ${c.name === 'kf_rf_soll' ? 'text-[10px] text-slate-500' : ''}`}>{c.name}</span><span className="mt-0.5 text-[10px] text-slate-500 line-clamp-2">{c[lang] || c.en}</span>{c.calculated && <span className="block text-[10px] text-slate-400">{w.view.calculated}</span>}</>}>{changed(c, lang)}</Pair>)}
                        <Pair name={w.view.written}>{s.writes ? w.view.yes : w.view.no}</Pair>
                        {plan?.kind === 'plan' && (
                            <>
                                <Head>{w.view.plan}</Head>
                                <p className="mt-2">{plan.purpose}</p>
                                {plan.hypothesis && <p className="mt-1.5"><span className="text-slate-500">{w.view.hypothesis}　</span>{plan.hypothesis}</p>}
                                {plan.criteria && <p className="mt-1.5"><span className="text-slate-500">{w.view.criteria}　</span>{plan.criteria}</p>}
                                {plan.steps.length > 0 && <ol className="mt-1.5 list-decimal pl-5 text-slate-400">{plan.steps.map((x, i) => <li key={i}>{x}</li>)}</ol>}
                            </>
                        )}
                        <Head>{w.view.findings}</Head>
                        {said.length === 0 && <p className="mt-2 text-slate-500">{w.view.noFindings}</p>}
                        {said.map((f, i) => <p key={i} className="mt-2">{f.kind === 'fact' && <span className="text-slate-500">{w.view.fact}　</span>}{f.text}</p>)}
                        <p className="mt-5 text-slate-400">{w.view.note}</p>
                    </>
                )}
            </Body>
            <Answers>
                <button type="button" onClick={log ? () => setLog(false) : onClose} className={PLAIN}>{log ? w.back : w.close}</button>
                {!log && s.runs.length > 0 && <button type="button" onClick={() => setLog(true)} className={GO}>{w.view.showLog}</button>}
            </Answers>
        </DialogFrame>
    );
};

/** Each measurement over the run, one line under another on one time axis. */
const Logs: React.FC<{ session: PublicSession; lang: DialogLang }> = ({ session, lang }) => {
    const w = OPEN_WORDS[lang].view;
    const [run, setRun] = useState(session.runs.length - 1);
    const r = session.runs[run];
    const tables = [r.idle, r.lls, r.inertia, r.log].filter((x): x is Samples => !!x);
    const end = Math.max(1, ...tables.map(t => t.rows[t.rows.length - 1][0] ?? 0));
    const seen = new Set<string>();
    return (
        <>
            {session.runs.length > 1 && (
                <div className="mt-3 flex flex-wrap gap-2">
                    {session.runs.map((_, i) => <button key={i} type="button" onClick={() => setRun(i)} className={`min-h-8 px-3 rounded text-[11px] cursor-pointer ${i === run ? 'bg-blue-500/15 text-blue-300' : 'bg-slate-800 text-slate-400'}`}>{w.run(i + 1)}</button>)}
                </div>
            )}
            {r.watch?.map(x => <Trace key={x.address} name={x.label ?? x.address} unit={x.label ? x.address : ''} end={end} points={x.values.map(([t, h]) => [t, parseInt(h, 16)])} />)}
            {tables.flatMap(t => t.channels.slice(1).flatMap((c, i) => {
                if (seen.has(c)) return [];
                const points = t.rows.flatMap((row): [number, number][] => (row[i + 1] === null || row[0] === null ? [] : [[row[0], row[i + 1]!]]));
                if (!points.length) return [];
                seen.add(c);
                return [<Trace key={c} name={channelName(c, lang)} unit={channelUnit(c)} end={end} points={points} />];
            }))}
            <p className="mt-2 flex justify-between font-mono text-[10px] text-slate-500"><span>0:00</span><span>{minutes(end)}</span></p>
        </>
    );
};

const Trace: React.FC<{ name: string; unit: string; end: number; points: readonly (readonly [number, number])[] }> = ({ name, unit, end, points }) => {
    const { d, lo, hi } = useMemo(() => {
        const lo = points.reduce((a, p) => Math.min(a, p[1]), Infinity);
        const hi = points.reduce((a, p) => Math.max(a, p[1]), -Infinity);
        // The low and the high of each of 250 slices, in order: a spike is not averaged away.
        const slice: { t: number; a: number; b: number }[] = [];
        for (const [t, v] of points) {
            const i = Math.min(249, Math.floor((t / end) * 250));
            const s = slice[i];
            if (!s) slice[i] = { t: i * 2, a: v, b: v }; else { s.a = Math.min(s.a, v); s.b = Math.max(s.b, v); }
        }
        const y = (v: number) => (hi === lo ? 14 : 27 - ((v - lo) / (hi - lo)) * 26).toFixed(1);
        return { lo, hi, d: slice.filter(Boolean).map((s, i) => `${i ? 'L' : 'M'}${s.t} ${y(s.a)}L${s.t} ${y(s.b)}`).join('') };
    }, [points, end]);
    return (
        <div className="py-2 border-b border-slate-800">
            <p className="flex justify-between gap-3"><span className="text-slate-300 truncate">{name}</span><span className="font-mono text-[10px] text-slate-500 whitespace-nowrap">{lo === hi ? say(lo) : `${say(lo)} – ${say(hi)}`} {unit}</span></p>
            <svg viewBox="0 0 500 28" preserveAspectRatio="none" className="mt-1 w-full h-7" role="img" aria-label={`${name} ${say(lo)} – ${say(hi)} ${unit}`}>
                <path d={d} fill="none" stroke="#26AEE4" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            </svg>
        </div>
    );
};
