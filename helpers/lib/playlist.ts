/**
 * Shared temporary .m3u8 playlist writer for multi-file/multi-mirror decrypters.
 */
import { createHash } from 'node:crypto';
import { readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CrawlItem } from './plugin_types.ts';

const PLAYLIST_PREFIX = 'mpv_jd_playlist_';
const PLAYLIST_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const PLAYLIST_KEEP = 8;

function pruneOldPlaylists(): void {
    try {
        const dir = tmpdir();
        const now = Date.now();
        const entries: { path: string; mtime: number }[] = [];
        for (const name of readdirSync(dir)) {
            if (!name.startsWith(PLAYLIST_PREFIX) || !name.endsWith('.m3u8')) continue;
            const full = join(dir, name);
            try {
                const st = statSync(full);
                entries.push({ path: full, mtime: st.mtimeMs });
            } catch {
                // ignore vanished temp files
            }
        }
        entries.sort((a, b) => b.mtime - a.mtime);
        for (let i = 0; i < entries.length; i++) {
            const e = entries[i];
            if (i >= PLAYLIST_KEEP || now - e.mtime > PLAYLIST_MAX_AGE_MS) {
                try {
                    unlinkSync(e.path);
                } catch {
                    // ignore busy files
                }
            }
        }
    } catch {
        // ignore tmpdir errors
    }
}

function sanitizeExtinfTitle(name: string): string {
    return name.replace(/[\r\n]+/g, ' ').trim() || 'Stream';
}

export function writePlaylistFile(title: string, items: CrawlItem[]): string {
    pruneOldPlaylists();
    const hash = createHash('sha1')
        .update(`${title}|${items.map((i) => i.url).join('|')}`)
        .digest('hex')
        .slice(0, 12);
    const filePath = join(tmpdir(), `${PLAYLIST_PREFIX}${hash}.m3u8`);

    const lines: string[] = ['#EXTM3U'];
    if (title) {
        lines.push(`#PLAYLIST:${sanitizeExtinfTitle(title)}`);
    }
    for (let idx = 0; idx < items.length; idx++) {
        const item = items[idx];
        const label = sanitizeExtinfTitle(item.name || `${title || 'Item'} #${idx + 1}`);
        lines.push(`#EXTINF:-1,${label}`);
        lines.push(item.url);
    }
    writeFileSync(filePath, `${lines.join('\n')}\n`, 'utf8');
    return filePath;
}
