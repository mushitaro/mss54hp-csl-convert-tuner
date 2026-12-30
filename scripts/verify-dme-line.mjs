/**
 * What DmeLine makes of a write telegram that comes back damaged, and of a line that stood still.
 *
 *     npm run verify:dme-line
 *
 * The K-line returns every byte we send. When a byte is lost the rest moves up, and a stretch of it can
 * have the shape of a telegram. Taken for the DME's refusal it ended a write that a repeat would have
 * saved: 17 of 500 on a simulated line that damages one telegram in ten.
 */
import assert from 'node:assert/strict';
import { CableError } from '../src/lib/mate/index.ts';
import { BULK } from '../src/lib/dme-link/dmePeer.ts';
import { DmeLine } from '../src/lib/dme-link/dmeLine.ts';
import { TransferTiming } from '../src/lib/dme-link/transferTiming.ts';
import { Ds2Control, Ds2ProgrammingControl, Ds2Status, buildDs2Frame, buildWriteMemoryPayload } from '../src/ported/ds2-tool/ds2.ts';

const AT = 0x204000;
const payload = buildWriteMemoryPayload(Ds2ProgrammingControl.WriteSegment, AT, new Uint8Array(32));
const refusal = buildDs2Frame(0x12, Ds2Status.REJECTED);
const verdict = (next) => buildDs2Frame(0x12, Ds2Status.ACKNOWLEDGE,
    Uint8Array.of(Ds2ProgrammingControl.WriteSegment, next >> 16, (next >> 8) & 255, next & 255, 32, 1));

/** Gives back what `line` makes of a telegram. */
const cable = (line) => {
    let rx = [];
    return {
        kind: 'test', keepsLineOnBaudChange: true, fault: null, sent: 0,
        get queued() { return rx.length; },
        async connect() { }, async disconnect() { }, async resume() { rx = []; }, async changeBaudRate() { },
        discard() { rx = []; }, observe() { },
        async send(bytes) { this.sent++; rx.push(...line(bytes)); },
        async take(count) {
            assert.ok(rx.length >= count, 'the test gives every byte that is asked for');
            return Uint8Array.from(rx.splice(0, count));
        },
    };
};
const ask = (line) => {
    const c = cable(line);
    return { cable: c, answer: new DmeLine(c, new TransferTiming(), () => { }).ask(Ds2Control.WRITE_MEMORY, payload, 100) };
};

const damaged = ask((bytes) => [...refusal, ...new Uint8Array(bytes.length - refusal.length)]);
await assert.rejects(damaged.answer, /Unexpected K-line echo/);
assert.equal(damaged.cable.sent, 1);
console.log('  ok  our own bytes coming back damaged are not the DME refusing, and nothing is sent again here');

const refused = await ask((bytes) => [...bytes, ...refusal]).answer;
assert.equal(refused.controlOrStatus, Ds2Status.REJECTED);
console.log('  ok  a refusal behind an intact echo is');

const elsewhere = await ask((bytes) => [...bytes, ...verdict(AT + 64)]).answer;
assert.equal(elsewhere.controlOrStatus, Ds2Status.ACKNOWLEDGE);
console.log('  ok  a verdict on another place reaches the caller, who stops on it');

// A standstill: the first telegram does not come back within its wait. The second try of the same question is met by
// the echo and the answer of the first, and its own come right behind them.
{
    const read = Uint8Array.of(0, 0, 0x20, 0, 8);
    let rx = [], sent = [], value = 0;
    const answer = (bytes) => buildDs2Frame(0x12, Ds2Status.ACKNOWLEDGE, new Uint8Array(bytes[bytes.length - 2]).fill(++value));
    const still = {
        kind: 'test', keepsLineOnBaudChange: true, fault: null,
        get queued() { return rx.length; },
        async connect() { }, async disconnect() { }, async resume() { rx = []; }, async changeBaudRate() { }, observe() { },
        discard() { const all = Uint8Array.from(rx); rx = []; return all; },
        async send(bytes) { sent.push([...bytes, ...answer(bytes)]); if (sent.length > 1) rx.push(...sent.splice(0).flat()); if (sent.length === 0) this.on = true; },
        async take(count, timeoutMs) {
            if (this.on && sent.length) rx.push(...sent.splice(0).flat());
            if (rx.length < count) { await new Promise((r) => setTimeout(r, timeoutMs)); throw new CableError('timeout', 'nothing'); }
            return Uint8Array.from(rx.splice(0, count));
        },
    };
    const once = { ...BULK, tries: 1 };
    const line = new DmeLine(still, new TransferTiming(), () => { });
    await assert.rejects(line.ask(Ds2Control.READ_MEMORY, read, 100, once));
    const { payload } = await line.ask(Ds2Control.READ_MEMORY, read, 100, once);
    assert.ok(payload[0] > 2, `the answer is number ${payload[0]}, from before this question was asked again`);
    console.log('  ok  after a standstill the answer from before it is not taken, and the question is answered in the same try');
}

console.log('verify:dme-line: ok');
