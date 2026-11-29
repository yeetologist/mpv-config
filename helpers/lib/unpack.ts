/**
 * Shared JS unpackers and stream URL decryptors:
 * - Dean Edwards p,a,c,k,e,d unpacker (radix 2..62)
 * - Hex / Unicode escape decoders
 * - KernelVideoSharing (kt_player) function/0/ license-code URL decryptor
 */

const PACKER_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

function toBase(num: number, radix: number): string {
    if (radix <= 36) return num.toString(radix);
    if (num === 0) return '0';
    let n = num;
    let out = '';
    while (n > 0) {
        out = PACKER_ALPHABET[n % radix] + out;
        n = Math.floor(n / radix);
    }
    return out;
}

function unescapePackerPayload(raw: string, quote: string): string {
    return raw
        .replace(/\\\\/g, '\u0000')
        .replace(new RegExp(`\\\\${quote}`, 'g'), quote)
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t')
        .replaceAll('\u0000', '\\');
}

/**
 * Unpack a single Dean Edwards `eval(function(p,a,c,k,e,d){...}(...))` block.
 * Returns the unpacked string or '' if no packer signature is found.
 */
export function unpackPacker(source: string): string {
    const blocks = unpackAllPackers(source);
    return blocks.length > 0 ? blocks[0] : '';
}

/**
 * Find and unpack every Dean Edwards packer block in an HTML/JS document.
 */
export function unpackAllPackers(source: string): string[] {
    const results: string[] = [];
    const re =
        /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?\}\(\s*(['"])([\s\S]*?)(?<!\\)\1\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(['"])([\s\S]*?)(?<!\\)\5\.split\(['"]\|['"]\)/g;

    for (let m = re.exec(source); m !== null; m = re.exec(source)) {
        const payloadQuote = m[1];
        const payload = unescapePackerPayload(m[2], payloadQuote);
        const radix = Number.parseInt(m[3], 10);
        let count = Number.parseInt(m[4], 10);
        const dictQuote = m[5];
        const symtab = unescapePackerPayload(m[6], dictQuote).split('|');

        if (!Number.isFinite(radix) || radix < 2 || radix > 62) continue;

        const lookup = new Map<string, string>();
        while (count > 0) {
            count--;
            const token = toBase(count, radix);
            const replacement = symtab[count];
            if (replacement) lookup.set(token, replacement);
        }

        const unpacked = payload.replace(/\b[0-9a-zA-Z]+\b/g, (word) => lookup.get(word) ?? word);
        results.push(unpacked);
    }

    return results;
}

export function decodeHexEscapes(input: string): string {
    return input.replace(/\\x([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

export function decodeUnicodeEscapes(input: string): string {
    return input.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function calcKvsSeed(licenseCode: string, hashRange: number): string {
    let f = '';
    for (const ch of licenseCode) {
        if (ch === '$') continue;
        const v = Number.parseInt(ch, 10);
        if (Number.isNaN(v)) return '';
        f += v !== 0 ? ch : '1';
    }
    const j = Math.floor(f.length / 2);
    const k = Number.parseInt(f.slice(0, j + 1), 10);
    const l = Number.parseInt(f.slice(j), 10);
    let fi = Math.abs(l - k);
    fi += Math.abs(k - l);
    fi *= 2;
    const s = String(fi);
    const mod = Math.floor(hashRange / 2) + 2;

    let out = '';
    for (let g2 = 0; g2 < j + 1; g2++) {
        const fDigit = Number.parseInt(s[g2] ?? '0', 10);
        for (let h = 1; h <= 4; h++) {
            const licDigit = Number.parseInt(licenseCode[g2 + h] ?? '0', 10);
            let n = licDigit + fDigit;
            if (n >= mod) n -= mod;
            out += String(n);
        }
    }
    return out;
}

/**
 * Port of JDownloader's KernelVideoSharingComV2.getDllinkCrypted / decryptHash.
 * Decrypts `function/0/https://...` URLs using the page's `license_code`.
 */
export function decryptKvsUrl(videoUrl: string, licenseCode: string, hashRange = 16): string {
    if (!videoUrl.startsWith('function/')) return videoUrl;
    if (!licenseCode) return videoUrl;

    const parts = videoUrl.split('/');
    if (parts.length < 8) return videoUrl;

    const rawHashPart = parts[7];
    const hashLen = 2 * hashRange;
    if (rawHashPart.length < hashLen) return videoUrl;

    let hash = rawHashPart.slice(0, hashLen);
    const nonConvertHash = rawHashPart.slice(hashLen);
    const seed = calcKvsSeed(licenseCode, hashRange);
    if (!seed) return videoUrl;

    for (let k = hash.length - 1; k >= 0; k--) {
        const chars = Array.from(hash);
        let l = k;
        for (let m = k; m < seed.length; m++) {
            l += Number.parseInt(seed[m], 10);
        }
        while (l >= chars.length) {
            l -= chars.length;
        }
        const tmp = chars[k];
        chars[k] = chars[l];
        chars[l] = tmp;
        hash = chars.join('');
    }

    parts[7] = hash + nonConvertHash;
    let result = parts.slice(2).join('/');
    if (videoUrl.endsWith('/') && !result.endsWith('/')) {
        result += '/';
    }
    return result;
}
