/**
 * HLS master playlist helpers shared by JD ports (mirrors JDownloader's HlsContainer.getHlsQualities /
 * findBestVideoByBandwidth: every #EXT-X-STREAM-INF entry, best = highest BANDWIDTH, first wins ties).
 */

export interface HlsVariant {
    url: string;
    bandwidth: number;
    height?: number;
}

export function parseHlsMaster(text: string, baseUrl: string): HlsVariant[] {
    const lines = text.split(/\r?\n/).map((l) => l.trim());
    const out: HlsVariant[] = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line.startsWith('#EXT-X-STREAM-INF')) continue;
        const next = lines.slice(i + 1).find((l) => l.length > 0 && !l.startsWith('#'));
        if (!next) continue;
        const bw = /BANDWIDTH=(\d+)/i.exec(line);
        const res = /RESOLUTION=\d+x(\d+)/i.exec(line);
        out.push({
            url: new URL(next, baseUrl).toString(),
            bandwidth: bw ? Number(bw[1]) : 0,
            height: res ? Number(res[1]) : undefined,
        });
    }
    return out;
}

export function pickBestHlsVariant(variants: HlsVariant[]): HlsVariant | undefined {
    let best: HlsVariant | undefined;
    for (const v of variants) {
        if (!best || v.bandwidth > best.bandwidth) best = v;
    }
    return best;
}
