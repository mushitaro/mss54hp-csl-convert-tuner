/**
 * The line between the link and a simulated DME, with the time every byte takes. The base class is the app's own
 * BufferedByteTransport, handed in because each script builds the app's code from the tree it was asked to test.
 */
const byteMs = (baud) => 11_000 / baud;
const THINK_MS = 40;

/** The wire: an echo, the thinking, the answer, each byte at its time. One answer comes late. */
export const wireOver = (BufferedByteTransport) => class Wire extends BufferedByteTransport {
    busyUntil = 0;
    sent = 0;
    hostBaud = 9600;
    /** Every how many answers one is late, or which one. */
    late = null;
    constructor(car, busy) { super(); this.car = car; this.busy = busy; }
    async open() { this.hostBaud = 9600; this.clearBuffer(); }
    async close() { }
    async reopen(baud) { this.hostBaud = baud; this.clearBuffer(); }
    async reopenGranted() { this.car.dmeBaud = 9600; await this.open(); return true; }
    reopenIsInPlace() { return true; }
    async recoverRead() { this.pumpError = null; this.clearBuffer(); }
    deliver(bytes, from, baud) {
        // As a cable hands them over: in pieces, not byte by byte.
        for (let i = 0; i < bytes.length; i += 30) {
            const piece = Uint8Array.from(bytes.slice(i, i + 30));
            setTimeout(() => { if (this.hostBaud === baud) this.receive(piece); }, from + (i + piece.length) * byteMs(baud) - performance.now());
        }
    }
    async write(bytes) {
        const now = performance.now(), baud = this.hostBaud, { car } = this;
        const n = this.sent++;
        const heard = now + bytes.length * byteMs(baud);
        this.deliver(bytes, now, baud);
        if (baud !== car.dmeBaud) return;
        if (heard < this.busyUntil && this.busy === 'drop') return;
        const lateBy = this.late?.(n, bytes) ?? 0;
        const start = Math.max(heard, this.busyUntil) + THINK_MS + lateBy;
        const p = bytes.subarray(3, bytes.length - 1);
        const address = p.length >= 4 ? (p[1] << 16) | (p[2] << 8) | p[3] : null;
        const reply = car.answer(bytes[2], p, address);
        this.busyUntil = start + reply.length * byteMs(baud);
        this.deliver(reply, start, baud);
    }
};
