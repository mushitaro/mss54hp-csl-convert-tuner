import { quiet } from './inbox.ts';
import type { Link } from './link.ts';
import { LinkError } from './linkError.ts';
import type { Peer } from './peer.ts';

/** Something to ask again and again. */
export interface Watched {
    readonly peer: Peer;
    readonly body: Uint8Array;
    /** How often it is wanted, in milliseconds. 0 means as often as the line allows. */
    readonly everyMs: number;
}

export interface RotaOptions {
    readonly link: Link;
    /** `at` is `performance.now()` when the answer was complete. */
    readonly onAnswer: (item: Watched, body: Uint8Array, at: number) => void;
    readonly onTrouble?: (item: Watched, error: LinkError) => void;
    /** Longest pause for an item that keeps failing, in milliseconds. */
    readonly longestPauseMs: number;
}

interface Entry {
    readonly item: Watched;
    dueAt: number;
    pauseMs: number;
}

/**
 * Decides which watched value is asked next. The line carries one exchange at a time, so every
 * value that nobody looks at slows down the ones somebody does look at: the set can be changed
 * while it runs.
 *
 * Each ask is sent once. For a value that is polled, the next sample is worth more than a repeat of
 * the last one. An item that fails is asked less often, so that a device that is switched off does
 * not take the line from the others.
 */
export class Rota {
    private readonly options: RotaOptions;
    private entries: Entry[] = [];
    private running: Promise<void> | null = null;
    private stopping = false;
    private wake: (() => void) | null = null;

    constructor(options: RotaOptions) {
        this.options = options;
    }

    /** Replaces what is watched. Items that stay keep their place in the order. */
    watch(items: readonly Watched[]): void {
        const now = performance.now();
        this.entries = items.map((item) => this.entries.find((e) => e.item === item) ?? { item, dueAt: now, pauseMs: 0 });
        this.wake?.();
    }

    start(): void {
        if (this.running) return;
        this.stopping = false;
        this.running = this.loop();
    }

    /** Resolves when the exchange in flight, if any, has finished. */
    async stop(): Promise<void> {
        this.stopping = true;
        this.wake?.();
        await this.running;
        this.running = null;
    }

    private async loop(): Promise<void> {
        while (!this.stopping) {
            const entry = this.mostOverdue();
            const now = performance.now();
            if (!entry || entry.dueAt > now) {
                await this.sleep(entry ? entry.dueAt - now : Infinity);
                continue;
            }
            const { item } = entry;
            try {
                const body = await this.options.link.readWhenFree(item.peer, item.body, { tries: 1 });
                const at = performance.now();
                entry.pauseMs = 0;
                // Counted from when it was due, so that a slow line does not make a slow value slower.
                entry.dueAt = Math.max(entry.dueAt + item.everyMs, at - item.everyMs);
                if (item.everyMs === 0) entry.dueAt = at;
                this.options.onAnswer(item, body, at);
            } catch (e) {
                if (!(e instanceof LinkError)) throw e;
                if (e.code === 'closed') return;
                entry.pauseMs = Math.min(this.options.longestPauseMs, Math.max(250, entry.pauseMs * 2));
                entry.dueAt = performance.now() + entry.pauseMs;
                this.options.onTrouble?.(item, e);
                // After a failure, give way once: a loop of instant failures must not starve the page.
                await quiet(0);
            }
        }
    }

    /** The one that has waited longest past its time. Ties go to the one listed first. */
    private mostOverdue(): Entry | undefined {
        let best: Entry | undefined;
        for (const entry of this.entries) if (!best || entry.dueAt < best.dueAt) best = entry;
        return best;
    }

    private sleep(ms: number): Promise<void> {
        return new Promise((resolve) => {
            const timer = ms === Infinity ? null : setTimeout(done, ms);
            const self = this;
            function done() {
                if (timer) clearTimeout(timer);
                self.wake = null;
                resolve();
            }
            this.wake = done;
        });
    }
}
