/**
 * `react` for the simulation: the real package for everything a module touches at load time
 * (createElement, forwardRef …), and a minimal hook host for the hooks, so a page hook can be called
 * as a function and re-rendered when its state changes — the way the page renders it, without a DOM.
 *
 * One HookHost per hook "component". setState schedules a re-render on a microtask (React batches the
 * same way); effects run after each render when their deps change, cleanups before.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const R = require('react');

let cur = null;
const changed = (a, b) => !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));

export class HookHost {
    constructor(fn) { this.fn = fn; this.slots = []; this.args = []; this.dirty = false; this.value = undefined; this.renders = 0; this.dead = false; }
    render(...args) {
        if (this.dead) return this.value;
        if (args.length) this.args = args;
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- the hooks below find the component being rendered here, as React's dispatcher does
        cur = this; this.i = 0; this.effects = [];
        try { this.value = this.fn(...this.args); } finally { cur = null; }
        for (const { slot, fn } of this.effects) {
            if (typeof slot.cleanup === 'function') slot.cleanup();
            const c = fn();
            slot.cleanup = typeof c === 'function' ? c : undefined;
        }
        this.renders++;
        return this.value;
    }
    schedule() {
        if (this.dirty || this.dead) return;
        this.dirty = true;
        queueMicrotask(() => { this.dirty = false; this.render(); });
    }
    unmount() {
        for (const s of this.slots) if (s && typeof s.cleanup === 'function') s.cleanup();
        this.dead = true;
    }
}

function slot(init) {
    const h = cur;
    if (!h) throw new Error('hook called outside a HookHost render');
    const i = h.i++;
    if (h.slots[i] === undefined) h.slots[i] = init();
    return [h, h.slots[i]];
}

export function useState(init) {
    const [h, s] = slot(() => ({ v: typeof init === 'function' ? init() : init }));
    if (!s.set) s.set = (next) => {
        const v = typeof next === 'function' ? next(s.v) : next;
        if (Object.is(v, s.v)) return;
        s.v = v;
        h.schedule();
    };
    return [s.v, s.set];
}
export function useMemo(fn, deps) {
    const [, s] = slot(() => ({}));
    if (!('v' in s) || changed(s.deps, deps)) { s.v = fn(); s.deps = deps; }
    return s.v;
}
export const useCallback = (fn, deps) => useMemo(() => fn, deps);
export function useRef(init) { const [, s] = slot(() => ({ current: init })); return s; }
export function useEffect(fn, deps) {
    const [h, s] = slot(() => ({}));
    if (deps === undefined || changed(s.deps, deps) || !s.ran) { s.deps = deps; s.ran = true; h.effects.push({ slot: s, fn }); }
}
export const useLayoutEffect = useEffect;
export function useReducer(reducer, init, initFn) {
    const [v, set] = useState(() => (initFn ? initFn(init) : init));
    return [v, (a) => set(prev => reducer(prev, a))];
}
export const useContext = (ctx) => ctx?._currentValue;
export const useId = () => 'sim';
export const useSyncExternalStore = (_sub, get) => get();

export const { createElement, forwardRef, Fragment, memo, createContext, Children, cloneElement, isValidElement, lazy, Suspense, startTransition, version } = R;
export default { ...R, useState, useMemo, useCallback, useRef, useEffect, useLayoutEffect, useReducer, useContext, useId, useSyncExternalStore };
