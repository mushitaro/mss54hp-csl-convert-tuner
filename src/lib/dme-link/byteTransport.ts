import { DmeLinkError } from './types';
import type { TransferTiming } from './transferTiming';
import { WebSerialTransport } from './webSerialTransport';
import { WebUsbFtdiTransport } from './webUsbFtdiTransport';
import { WebBleTransport } from './webBleTransport';
import { DEV_VARIANT_IS_PREVIEW, featureEnabled } from '../features';

/**
 * What a lost link does the most harm to.
 *
 *   - `erase` — anything that erases flash: WRITE, the flash-counter reset, the service-block
 *     restore, and FAST READ, which erases and restores a sector in the middle of an ordinary read.
 *   - `actuator` — holding the cams of a running engine at a commanded angle.
 */
export type TransportHazard = 'erase' | 'actuator';

/**
 * The contract `webSerialTransport.ts` has always claimed to implement and never declared.
 *
 * Its header comment said it "mirrors the reference app's IByteTransport contract" while no such
 * TypeScript interface existed, so there was nothing stopping a second backend from drifting. There
 * is a second backend now — WebUSB, for Android — so the contract becomes real.
 *
 * Every member here is one the DS2 layer already calls. This is deliberately a description of the
 * existing surface, not a redesign of it: `WebSerialDmeLink` makes 21 transport calls and not one of
 * them changes.
 */
export interface ByteTransport {
    setTiming(timing: TransferTiming | null): void;
    open(): Promise<void>;
    /**
     * Opens the cable this transport last held, WITHOUT asking the user to pick it.
     *
     * For the in-run reconnect (liveSupervisor.ts). A datalog that loses its link mid-drive has no
     * user gesture to spend on a port picker — the driver is driving — and the cable is the one
     * they already chose. So this never falls back to a picker: one opened from a timer is refused
     * by the browser, and a picker that did open would be a dialog over a moving car. It throws when
     * that cable is not there to be reopened, and the run counts the attempt as failed.
     *
     * Optional: a bench or fake transport without it simply does not reconnect.
     */
    reopenGranted?(): Promise<void>;
    close(): Promise<void>;
    reopen(baudRate: number): Promise<void>;
    /**
     * Whether `reopen` changes the rate on the OPEN handle, without closing the port.
     *
     * A capability question, not a platform check — which is what lets the DS2 layer stay ignorant
     * of its backend while still refusing to do something only one backend can survive. Web Serial
     * has no in-place baud change at all (`close()` + `open()` is mandatory, WICG/serial has no
     * `setOptions`), so a boost there begins with a port transition no other DS2 tool produces, and
     * moves DTR/RTS across it. The FTDI vendor path assigns the divisor on the open handle and never
     * disturbs the line, exactly as the reference tool's `FT_SetBaudRate` does.
     *
     * It matters most for the WRITE path: there the switch can only be sent after the erase, so the
     * one moment a transition could desync the link is the moment the ECU is least able to survive
     * it. See writePartialBinInner.
     */
    reopenIsInPlace(): boolean;
    write(bytes: Uint8Array): Promise<void>;
    /**
     * Synchronous by contract, and it must stay that way. `resyncTransport` calls it without
     * awaiting and `drainUntilQuiet` reads `bufferedLength()` straight afterwards expecting zero
     * (webSerialDmeLink.ts:1199-1230). Returning a promise here would silently change the shape of
     * code that was tuned against a real car.
     */
    purge(): void;
    bufferedLength(): number;
    hasReadError(): boolean;
    peekReadError(): Error | null;
    recoverRead(): Promise<void>;
    readExact(length: number, timeoutMs: number): Promise<Uint8Array>;
    /**
     * Trades idle wakeups for response latency, for the duration of a datalog.
     *
     * Optional because only the FTDI backend has the knob: Web Serial exposes no equivalent at all,
     * so a run there gets whatever the driver does and this is a silent no-op — worth stating,
     * because it means the two backends' measured sample rates are not directly comparable.
     *
     * Best-effort on the backend that does have it. A chip that refuses logs slower, which is what
     * it was doing before; it must never be able to fail a run.
     */
    setLatencyTimer?(mode: 'log' | 'idle'): Promise<void>;
    /**
     * Why this link must not carry an operation yet, in words for the screen; null when it may.
     *
     * Asked by the link before the first byte of each such operation, so no screen, voice command or
     * later caller can reach one around it. Optional and permissive when absent, because the two
     * cable backends have done these on the car; a NEW backend is what has to answer.
     */
    refusalFor?(hazard: TransportHazard): string | null;
    /**
     * Whether this link can run at a rate at all. Asked before arming anything that erases in order to
     * reach a faster rate: finding out afterwards would mean the erase bought nothing. Absent means
     * the rates of the DS2 table.
     */
    supportsBaud?(baudRate: number): boolean;
}

/**
 * Which backend can reach a DME here.
 *
 * 'none' is a real answer, not an error: the file-upload workflow stays fully usable without any
 * hardware transport, so this only gates the direct-DME features.
 */
export type TransportKind = 'web-serial' | 'web-usb-ftdi' | 'web-ble' | 'none';

/**
 * iPhone, iPad or iPod. An iPad calls itself a Macintosh; a Mac has no touch screen.
 *
 * Every browser there is WebKit underneath, so this is what says that no cable can work, whatever
 * the browser is called.
 */
export function isIosPlatform(): boolean {
    if (typeof navigator === 'undefined') return false;
    return /iPhone|iPad|iPod/.test(navigator.userAgent)
        || (/Macintosh/.test(navigator.userAgent) && (navigator.maxTouchPoints ?? 0) > 1);
}

/** Whether this build offers the BLE dongle at all — see `bleDongle` in features.ts. Read from the tag
 *  rather than through build-variant.ts, which is a React module and this is not. */
export function bleDongleOffered(): boolean {
    const variant = typeof document === 'undefined' ? ''
        : document.querySelector('meta[name="app-variant"]')?.getAttribute('content') ?? '';
    return featureEnabled('bleDongle', DEV_VARIANT_IS_PREVIEW || variant === 'preview');
}

/**
 * True on Android, which is the one platform where capability detection cannot decide for us.
 *
 * `userAgentData.platform` is Chromium's own structured answer and is not subject to the UA-string
 * freezing games; the regex is the fallback for engines that do not expose it.
 */
export function isAndroidPlatform(): boolean {
    if (typeof navigator === 'undefined') return false;
    const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
    if (uaData?.platform) return uaData.platform === 'Android';
    return /android/i.test(navigator.userAgent);
}

/**
 * Picks the backend for this browser.
 *
 * **This is the one place in the app that looks at the platform rather than at a capability, and it
 * has to.** Chrome for Android 138+ exposes `navigator.serial`, so `'serial' in navigator` is true
 * there — but it enumerates *only* Bluetooth RFCOMM serial-port emulation, and a USB K+DCAN cable
 * never appears in its picker. There is no feature test that separates "Web Serial that can see USB
 * adapters" from "Web Serial that can see only Bluetooth SPP": both objects are identical, and the
 * difference shows up as an empty chooser after the user has already tapped through a permission
 * prompt. So Android is asked by name and routed to WebUSB.
 *
 * An iPhone has neither, and gets the BLE dongle where the browser has Web Bluetooth (Bluefy; Safari
 * and Chrome for iOS do not). Everywhere else a cable stays the default even when Bluetooth exists:
 * it is the link that may write.
 *
 * `?transport=webusb` / `?transport=webserial` / `?transport=webble` overrides the choice. It costs nothing on a static
 * export, and it is what lets the WebUSB path be driven from a desktop bench rig — which matters a
 * great deal when the alternative is testing a new byte transport for the first time in a car.
 */
export function detectTransportKind(): TransportKind {
    // Static prerender: neither API can exist, and answering 'none' here would bake an
    // "unsupported browser" notice into the exported HTML. Callers must resolve this after mount.
    if (typeof navigator === 'undefined' || typeof location === 'undefined') return 'none';

    const forced = new URLSearchParams(location.search).get('transport');
    if (forced === 'webusb') return WebUsbFtdiTransport.isSupported() ? 'web-usb-ftdi' : 'none';
    if (forced === 'webserial') return WebSerialTransport.isSupported() ? 'web-serial' : 'none';
    const ble = WebBleTransport.isSupported() && bleDongleOffered();
    if (forced === 'webble') return ble ? 'web-ble' : 'none';

    if (isIosPlatform()) return ble ? 'web-ble' : 'none';
    if (isAndroidPlatform()) return WebUsbFtdiTransport.isSupported() ? 'web-usb-ftdi' : 'none';
    return WebSerialTransport.isSupported() ? 'web-serial' : 'none';
}

/**
 * Builds the transport this browser can actually use.
 *
 * Detection happens here rather than being passed in, so the decision is made at connect time — a
 * phone that gains an OTG adapter between page load and the first tap does not need a reload.
 */
export function createDmeTransport(): ByteTransport {
    switch (detectTransportKind()) {
        case 'web-serial': return new WebSerialTransport();
        case 'web-usb-ftdi': return new WebUsbFtdiTransport();
        case 'web-ble': return new WebBleTransport();
        default: throw new DmeLinkError(
            'No serial transport is available in this browser. Chrome or Edge is required on desktop; ' +
            'on Android, Chrome with a USB OTG adapter; on an iPhone, Bluefy with the BLE dongle.');
    }
}
