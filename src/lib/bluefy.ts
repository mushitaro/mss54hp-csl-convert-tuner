import { bleDongleOffered, isIosPlatform } from './dme-link/byteTransport';

/**
 * The way from an iPhone's Safari to a browser that can reach the BLE dongle.
 *
 * WebKit has no Web Bluetooth, so neither Safari, nor Chrome for iOS, nor a page opened from the home
 * screen can. Bluefy is a free browser that adds it, and TSUNAGI's MIXTURE already runs there
 * (operator, 2026-12-22); the address forms below were tried on the operator's iPhone for that app
 * and are not in the vendor's documents.
 */
export const BLUEFY_STORE = 'https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055';

/** Opens this page in Bluefy, full screen. Without the query: `bluefy-pwa://` takes a host and a path. */
export function bluefyUrl(at: { host: string; pathname: string }): string {
    return `bluefy-pwa://${at.host}${at.pathname}`;
}

/** Only where the dongle is on offer: sending a production visitor to another browser for a link that
 *  build does not have would be a wasted trip. */
export function bluefyWouldHelp(): boolean {
    return isIosPlatform() && bleDongleOffered() && !navigator.bluetooth;
}
