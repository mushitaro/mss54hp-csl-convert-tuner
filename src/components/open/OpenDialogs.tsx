'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Bot, ChevronRight, Copy, Globe } from 'lucide-react';
import { DialogFrame } from '@/components/DialogFrame';
import type { OpenCode } from '@/hooks/useOpenLink';
import type { PublishOutcome } from '@/hooks/useOpenSessions';
import type { DialogLang } from '@/lib/dialog-text';
import { measuredOf, secondsOf } from '@/lib/open/publicSession';
import { SYMPTOMS } from '@/lib/open/symptoms';
import { OPEN_WORDS, minutes, tellingNames } from '@/lib/open/words';

/**
 * The free link's dialogs, in the order an owner meets them: how to use the AI (ACW pressed without a
 * sign-in), what will be public, the connection code, and what was published. The shape is the family's
 * (DialogFrame, the answers under a rule).
 */
const ANSWER = 'px-4 py-3 rounded text-[10px] font-bold tracking-widest cursor-pointer transition-colors';
export const PLAIN = `${ANSWER} text-slate-400 hover:text-slate-200`;
export const GO = `${ANSWER} text-blue-300 bg-blue-500/15 hover:bg-blue-500/25`;
export const RED = `${ANSWER} text-red-400 hover:text-red-300`;
const HEAD = 'text-[10px] font-bold tracking-widest';
export const Body: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1 text-[11px] leading-relaxed text-slate-300">{children}</div>
);
export const Answers: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="shrink-0 flex justify-end gap-2 pt-3 mt-3 border-t border-slate-800">{children}</div>
);
const LINK = 'inline-block text-[11px] text-blue-400 hover:text-blue-300 underline underline-offset-2 transition-colors';

export const CopyButton: React.FC<{ text: string; lang: DialogLang }> = ({ text, lang }) => {
    const [done, setDone] = useState(false);
    const w = OPEN_WORDS[lang];
    return (
        <button
            type="button"
            onClick={() => { void navigator.clipboard?.writeText(text).then(() => setDone(true), () => { /* it can still be selected */ }); }}
            className="shrink-0 -my-2 py-2 inline-flex items-center gap-1.5 text-[10px] font-bold tracking-widest text-blue-400 hover:text-blue-300 cursor-pointer whitespace-nowrap"
        >
            <Copy className="w-3 h-3" /> {done ? w.copied : w.copy}
        </button>
    );
};

/** ACW pressed without a sign-in. `free`: whether the free way can be taken now. */
export const ChooseDialog: React.FC<{
    lang: DialogLang;
    free: 'checking' | 'ready' | 'offline' | 'off';
    onFree: () => void;
    signedIn: { title: string; body: string; mesh: { href: string; label: string }; onSignIn?: () => void; signInLabel: string };
    onClose: () => void;
}> = ({ lang, free, onFree, signedIn, onClose }) => {
    const w = OPEN_WORDS[lang];
    const note = free === 'ready' ? w.choose.freeBody : w.choose[free];
    return (
        <DialogFrame icon={<Bot className="w-3.5 h-3.5 text-blue-400" />} title={w.choose.title} closeLabel={w.close} onClose={onClose} autoHeight>
            <Body>
                <p className="mb-4">{w.choose.intro}</p>
                <button
                    type="button" onClick={onFree} disabled={free !== 'ready'}
                    className="w-full text-left flex items-center gap-3 rounded-md bg-slate-800 hover:bg-slate-700/70 disabled:hover:bg-slate-800 p-4 cursor-pointer disabled:cursor-default transition-colors"
                >
                    <span className="flex-1">
                        <span className={`block text-[12px] font-bold tracking-wide ${free === 'ready' ? 'text-blue-300' : 'text-slate-500'}`}>{w.choose.free}</span>
                        <span className="block mt-1.5 text-slate-400">{note}</span>
                    </span>
                    <ChevronRight className={`w-4 h-4 shrink-0 ${free === 'ready' ? 'text-blue-300' : 'text-slate-600'}`} />
                </button>
                <div className="mt-3 rounded-md bg-slate-800 p-4">
                    <p className="text-[12px] font-bold tracking-wide text-slate-200">{signedIn.title}</p>
                    <p className="mt-1.5 text-slate-400">{signedIn.body}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-1">
                        {signedIn.onSignIn && (
                            <button type="button" onClick={signedIn.onSignIn} className="py-2 text-[11px] font-bold tracking-wide text-slate-200 hover:text-white cursor-pointer inline-flex items-center gap-1">
                                {signedIn.signInLabel} <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                        )}
                        <a href={signedIn.mesh.href} target="_blank" rel="noopener noreferrer" className={`${LINK} py-2`}>{signedIn.mesh.label}</a>
                    </div>
                </div>
            </Body>
            <Answers><button type="button" onClick={onClose} className={PLAIN}>{w.close}</button></Answers>
        </DialogFrame>
    );
};

const Items: React.FC<{ title: string; tone: string; items: readonly string[] }> = ({ title, tone, items }) => (
    <div className="mt-3">
        <p className={`${HEAD} ${tone}`}>{title}</p>
        <ul className="mt-1">
            {items.map(t => <li key={t} className="flex gap-2"><span className="text-slate-600 shrink-0">–</span><span>{t}</span></li>)}
        </ul>
    </div>
);

/** What will be public. No X and no way past it but the two answers. */
export const ConsentDialog: React.FC<{ lang: DialogLang; privacyUrl: string; onAgree: () => void; onCancel: () => void }> = ({ lang, privacyUrl, onAgree, onCancel }) => {
    const w = OPEN_WORDS[lang];
    return (
        <DialogFrame icon={<Globe className="w-3.5 h-3.5 text-blue-400" />} title={w.consent.title} closeLabel={w.close} autoHeight>
            <Body>
                <p>{w.consent.lead}</p>
                <Items title={w.consent.yes} tone="text-blue-300" items={w.consent.yesList} />
                <Items title={w.consent.no} tone="text-slate-400" items={w.consent.noList} />
                <p className="mt-3 text-slate-400">{w.consent.before}</p>
                <p className="mt-2 text-slate-400">{w.consent.service}</p>
                <a href={privacyUrl} target="_blank" rel="noopener noreferrer" className={`${LINK} mt-2`}>{w.consent.policy}</a>
            </Body>
            <Answers>
                <button type="button" onClick={onCancel} className={PLAIN}>{w.cancel}</button>
                <button type="button" onClick={onAgree} className={GO}>{w.consent.go}</button>
            </Answers>
        </DialogFrame>
    );
};

const Quote: React.FC<{ text: string; mono?: boolean; lang: DialogLang }> = ({ text, mono, lang }) => (
    <div className="mt-2 rounded bg-slate-800 px-3 py-2.5 flex items-center justify-between gap-3">
        <span className={`text-slate-200 ${mono ? 'break-all font-mono text-[10px]' : 'break-words'}`}>{text}</span>
        <CopyButton text={text} lang={lang} />
    </div>
);

export const CodeDialog: React.FC<{
    lang: DialogLang; mcp: string; code: OpenCode | null; refused: 'off' | 'tab' | 'day' | null; detail: string | null;
    onNew: () => void; onCancel: () => void;
}> = ({ lang, mcp, code, refused, detail, onNew, onCancel }) => {
    const w = OPEN_WORDS[lang];
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
    const expired = !!code && now >= code.until;
    const live = !!code && !expired;
    const state = refused ? w.code.refused[refused] : expired ? w.code.expired : live ? w.code.waiting : detail ?? w.code.asking;
    return (
        <DialogFrame icon={<Bot className="w-3.5 h-3.5 text-blue-400" />} title={w.code.title} closeLabel={w.close} autoHeight>
            <Body>
                <div className="text-center pt-2 pb-1">
                    <p className={`font-mono text-[28px] leading-none font-bold tracking-widest ${live ? 'text-slate-100' : 'text-slate-600'}`}>{code?.code ?? '····-····'}</p>
                    <p className="mt-3 text-slate-400">{w.code.note}</p>
                </div>
                <div className="mt-5"><p>{w.code.one}</p><Quote text={mcp} mono lang={lang} /></div>
                <div className="mt-4"><p>{w.code.two}</p><Quote text={w.code.say(code?.code ?? '····-····')} lang={lang} /></div>
                <p role="status" className={`mt-5 flex items-center gap-2 ${refused ? 'text-red-400' : 'text-amber-400'}`}>
                    {!refused && !expired && <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0" />}
                    {state}
                </p>
            </Body>
            <Answers>
                <button type="button" onClick={onCancel} className={PLAIN}>{w.cancel}</button>
                {expired && !refused && <button type="button" onClick={onNew} className={GO}>{w.code.again}</button>}
            </Answers>
        </DialogFrame>
    );
};

const Line: React.FC<{ name: string; mono?: boolean; children: React.ReactNode }> = ({ name, mono, children }) => (
    <div className="flex gap-3.5 py-2 border-b border-slate-800">
        <span className="w-[88px] shrink-0 text-slate-500">{name}</span>
        <span className={`text-slate-200 ${mono ? 'font-mono' : ''}`}>{children}</span>
    </div>
);

/** After a stop or a save: what everybody can now read, and the code that takes it down. */
export const PublishedDialog: React.FC<{ lang: DialogLang; outcome: Extract<PublishOutcome, { ok: true }>; onRemove: () => void; onClose: () => void }> = ({ lang, outcome, onRemove, onClose }) => {
    const w = OPEN_WORDS[lang];
    const { session: s, code, replaced } = outcome;
    const names = tellingNames(measuredOf(s), lang);
    const closeRef = useRef<HTMLButtonElement>(null);
    useEffect(() => { closeRef.current?.focus(); }, []);
    return (
        <DialogFrame icon={<Globe className="w-3.5 h-3.5 text-blue-400" />} title={replaced ? w.done.titleAgain : w.done.title} closeLabel={w.close} onClose={onClose} autoHeight>
            <Body>
                <Line name={w.done.trouble}>{s.symptoms.length ? s.symptoms.map(x => SYMPTOMS[x].title[lang]).join(lang === 'ja' ? '、' : ', ') : <span className="text-slate-500">{w.done.noTrouble}</span>}</Line>
                <Line name={w.done.measured}>{names.slice(0, 8).join(lang === 'ja' ? '、' : ', ') || '–'}{names.length > 8 ? ` ${w.list.others(names.length - 8)}` : ''}</Line>
                <Line name={w.done.seconds} mono>{minutes(secondsOf(s))}</Line>
                <Line name={w.done.changes} mono>{s.changes.length}</Line>
                <Line name={w.done.software} mono>{s.software ?? '–'}</Line>
                <Line name={w.done.month} mono>{s.month}</Line>
                <p className="mt-3 text-slate-400">{w.done.more}</p>
                <div className="mt-4 rounded-md bg-slate-800 p-3.5">
                    <p className={`${HEAD} text-slate-400`}>{w.done.code}</p>
                    <div className="mt-2 flex items-center justify-between gap-3">
                        <span className="font-mono text-sm tracking-wider text-slate-100">{code}</span>
                        <CopyButton text={code} lang={lang} />
                    </div>
                </div>
                <p className="mt-3 text-slate-400">{w.done.codeNote}</p>
            </Body>
            <Answers>
                <button type="button" onClick={onRemove} className={RED}>{w.done.remove}</button>
                <button ref={closeRef} type="button" onClick={onClose} className={GO}>{w.close}</button>
            </Answers>
        </DialogFrame>
    );
};
