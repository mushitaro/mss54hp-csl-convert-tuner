'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Replaces a horizontally scrolling strip's scrollbar with a fade on whichever edge still has
 * content behind it.
 *
 * The bar had to go: it renders 10px tall inside a 44px row, directly under the active tab's 2px
 * underline, so the row read as two competing rules. A fade costs no height at all.
 *
 * Only the overflowing side fades. A permanent fade on both edges would say "there is more this
 * way" while scrolled hard against a stop, which is exactly when there isn't — and an indicator
 * that is always on communicates nothing. Nothing is lost in exchange: Chromium maps a vertical
 * wheel onto a container that only scrolls horizontally, and the tabs are real buttons, so Tab-key
 * focus scrolls them into view on its own.
 *
 * ## What the fade may cover (2026-12-16)
 *
 * The fade is a cue about what is NOT in view, so it must never sit on what is. Two places it did,
 * or had no cue at all:
 *
 * - The tab strip. A tab scrolled into view — by Tab-key focus, or by anything that calls
 *   scrollIntoView — stopped flush against the edge, which is exactly where the 24px fade is, so the
 *   tab just brought into view lost its first letter under it: "AMBDA FEEDBACK" at 1440 (measured).
 *   So the strip carries `scroll-padding-inline` of the fade's width, which every scroll-into-view
 *   honours, and `reveal()` brings a chosen child clear of both fades — the active tab, whatever
 *   chose it.
 * - The map grid (MapEditor), `{ left: false, keepScrollbar: true }`. Twenty columns of 50px do not
 *   fit an 873px pane, and the last one on screen was cut mid-number ("1.00") with nothing saying
 *   the grid goes on — the 3px bar at the foot of a tall pane is a position mark, not a cue. The
 *   right edge fades while columns remain; the left never does, because the sticky load column
 *   already stands there. The mask stops short of the vertical scrollbar, so the bar is not faded
 *   with the cells.
 */
export function useEdgeFade(
    fadePx = 24,
    { left: fadeLeft = true, keepScrollbar = false }: { left?: boolean; keepScrollbar?: boolean } = {},
) {
    const ref = useRef<HTMLDivElement>(null);
    const [edges, setEdges] = useState({ left: false, right: false, gutter: 0 });
    /** The child `reveal` last brought into view, kept there across resizes. */
    const pinned = useRef<HTMLElement | null>(null);

    const place = useCallback((child: HTMLElement | null) => {
        const el = ref.current;
        if (!el || !child || !child.isConnected || el.clientWidth === 0) return;
        const box = el.getBoundingClientRect();
        const c = child.getBoundingClientRect();
        const from = c.left - box.left + el.scrollLeft;
        const to = from + c.width;
        if (from - fadePx < el.scrollLeft) el.scrollLeft = Math.max(0, from - fadePx);
        else if (to + fadePx > el.scrollLeft + el.clientWidth) el.scrollLeft = to + fadePx - el.clientWidth;
    }, [fadePx]);

    useEffect(() => {
        const el = ref.current;
        if (!el) return;

        const update = () => {
            // 1px of slack: fractional layout widths leave scrollLeft a hair short of the true
            // maximum, which would otherwise strand a fade on the right edge at the end of the
            // scroll.
            const max = el.scrollWidth - el.clientWidth;
            // The vertical scrollbar's width, which the mask lets through.
            const gutter = keepScrollbar ? Math.max(0, el.offsetWidth - el.clientWidth) : 0;
            setEdges(prev => {
                const next = { left: fadeLeft && el.scrollLeft > 1, right: el.scrollLeft < max - 1, gutter };
                return prev.left === next.left && prev.right === next.right && prev.gutter === next.gutter ? prev : next;
            });
        };

        update();
        el.addEventListener('scroll', update, { passive: true });
        // Covers the container getting narrower. It does NOT cover the content getting wider: the
        // strip is flex-1, so its own box is unchanged when what is inside it grows — so the first
        // child is observed as well (the map grid's table, which grows with its zoom).
        // A resize also brings the revealed child back clear of the fades: the strip narrows AFTER a
        // tab is chosen when the log readout beside it appears (START TUNE → LAMBDA FEEDBACK, 900px:
        // revealed in 289px, then cut at the right edge once the strip was 225). Only a resize does —
        // a wheel or a swipe stays where the reader put it.
        const ro = new ResizeObserver(() => {
            update();
            place(pinned.current);
        });
        ro.observe(el);
        if (el.firstElementChild) ro.observe(el.firstElementChild);
        // Which is exactly what a webfont swap does. Tab labels are laid out in the fallback face
        // first, and Inter's metrics can push a strip that fit into one that overflows — with no
        // scroll, no resize and no DOM change to notice it by, leaving the right edge unfaded until
        // the user happens to scroll. `fonts` is undefined in jsdom-style environments, hence the
        // guard.
        document.fonts?.ready.then(update);
        // Insurance for the tab set itself changing. Today every tab is always rendered and only
        // its `disabled` attribute varies, so this never fires — it is here so that making a tab
        // conditional later does not silently strand the fades. Direct children only: the grid's
        // cells change at the sample rate, and each change would read the layout again for nothing.
        const mo = new MutationObserver(update);
        mo.observe(el, { childList: true });

        return () => {
            el.removeEventListener('scroll', update);
            ro.disconnect();
            mo.disconnect();
        };
    }, [fadeLeft, keepScrollbar, place]);

    /**
     * Scrolls the strip, and only the strip, so that `child` stands clear of both fades. Not
     * scrollIntoView: that scrolls every scrollable ancestor too, and the page must not move
     * because a tab changed.
     */
    const reveal = useCallback((child: HTMLElement | null) => {
        pinned.current = child;
        place(child);
    }, [place]);

    const g = edges.gutter;
    const stops = [
        edges.left ? `transparent 0, black ${fadePx}px` : 'black 0',
        !edges.right
            ? 'black 100%'
            : g
              ? `black calc(100% - ${fadePx + g}px), transparent calc(100% - ${g}px), black calc(100% - ${g}px)`
              : `black calc(100% - ${fadePx}px), transparent 100%`,
    ];
    const mask = `linear-gradient(to right, ${stops.join(', ')})`;

    return {
        ref,
        reveal,
        style: { maskImage: mask, WebkitMaskImage: mask, scrollPaddingInline: `${fadePx}px` } as React.CSSProperties,
    };
}
