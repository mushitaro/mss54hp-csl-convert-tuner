/**
 * The data number of a user-info entry as this app shows it, ported from the reference Mss54Ds2Tool
 * source (DmeAifUserInfo.cs). The entry itself is read by src/lib/ds2-next, which leaves the two letters
 * at the end as the bytes they are.
 */

function decodeSixBitLetter(value: number): string {
    if (value < 1 || value > 26) return '?';
    return String.fromCharCode(65 + value - 1);
}

/** AIF "data stand"/software-number field (5 bytes: 24-bit number + 2 packed 6-bit letters). */
export function decodeDataStand(bytes5: Uint8Array): string {
    const value = (bytes5[0] << 16) | (bytes5[1] << 8) | bytes5[2];
    const packed = ((bytes5[3] & 0xF) << 8) | bytes5[4];
    const letter1 = decodeSixBitLetter((packed >> 6) & 0x3F);
    const letter2 = decodeSixBitLetter(packed & 0x3F);
    return `${String(value).padStart(6, '0')}${letter1}${letter2}`;
}
