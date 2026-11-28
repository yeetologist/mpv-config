/**
 * stream_info_helper.ts
 * Helper utility for mpv stream-info.lua:
 * 1. Downloads and converts video thumbnails into raw 32-bit BGRA bytes for mpv's overlay-add.
 * 2. Opens URLs in the default web browser.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve as resolvePath } from 'node:path';

function getHash(text: string): string {
    return createHash('md5').update(text, 'utf8').digest('hex').slice(0, 12);
}

async function fetchThumbnail(urlOrPath: string, outputPath: string, width = 240, height = 135): Promise<boolean> {
    if (!urlOrPath || !outputPath) return false;

    const expectedSize = width * height * 4;
    if (existsSync(outputPath)) {
        try {
            if (statSync(outputPath).size === expectedSize) return true;
        } catch {
            // proceed
        }
    }

    mkdirSync(dirname(resolvePath(outputPath)), { recursive: true });
    let tempFile = '';
    let inputSrc = urlOrPath;
    let isTemp = false;

    try {
        if (urlOrPath.startsWith('http://') || urlOrPath.startsWith('https://')) {
            const ext = urlOrPath.toLowerCase().includes('webp') ? '.webp' : '.jpg';
            tempFile = join(tmpdir(), `thumb_dl_${getHash(urlOrPath)}${ext}`);

            const resp = await fetch(urlOrPath, {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
                signal: AbortSignal.timeout(8000),
            });
            if (!resp.ok) return false;
            writeFileSync(tempFile, new Uint8Array(await resp.arrayBuffer()));
            inputSrc = tempFile;
            isTemp = true;
        } else if (!existsSync(urlOrPath)) {
            return false;
        }

        const args = ['-y', '-v', 'error'];
        if (!isTemp && !/\.(?:jpg|png|webp|jpeg)$/i.test(inputSrc)) {
            args.push('-ss', '00:00:01');
        }
        args.push(
            '-i',
            inputSrc,
            '-vf',
            `scale=${width}:${height}`,
            '-vframes',
            '1',
            '-f',
            'rawvideo',
            '-pix_fmt',
            'bgra',
            outputPath,
        );

        const res = spawnSync('ffmpeg', args, { stdio: 'ignore', timeout: 10000, windowsHide: true });

        if (isTemp && tempFile && existsSync(tempFile)) {
            try {
                unlinkSync(tempFile);
            } catch {
                // ignore
            }
        }

        return Boolean(res.status === 0 && existsSync(outputPath) && statSync(outputPath).size === expectedSize);
    } catch (err) {
        process.stderr.write(`Error fetching thumbnail: ${err instanceof Error ? err.message : String(err)}\n`);
        return false;
    }
}

function openUrl(rawUrl: string): void {
    if (!rawUrl) return;
    let target = rawUrl.trim();
    if (!target.startsWith('http://') && !target.startsWith('https://')) {
        if (target.length === 11 && !target.includes('/') && !target.includes('\\')) {
            target = `https://www.youtube.com/watch?v=${target}`;
        } else if (!existsSync(target)) {
            return;
        }
    }
    if (process.platform === 'win32') {
        spawnSync('cmd', ['/c', 'start', '', target], { stdio: 'ignore', windowsHide: true });
    } else if (process.platform === 'darwin') {
        spawnSync('open', [target], { stdio: 'ignore' });
    } else {
        spawnSync('xdg-open', [target], { stdio: 'ignore' });
    }
}

async function main(): Promise<void> {
    const argv = process.argv.slice(2);
    if (argv.length < 1) {
        console.log('Usage: stream_info_helper.ts [fetch|open-url] ...');
        process.exit(1);
    }

    const action = argv[0].toLowerCase();
    if (action === 'fetch') {
        if (argv.length < 3) {
            console.log('Usage: stream_info_helper.ts fetch <url_or_path> <output_bgra> [w] [h]');
            process.exit(1);
        }
        const ok = await fetchThumbnail(
            argv[1],
            argv[2],
            argv[3] ? Number.parseInt(argv[3], 10) : 240,
            argv[4] ? Number.parseInt(argv[4], 10) : 135,
        );
        process.exit(ok ? 0 : 1);
    } else if (action === 'open' || action === 'open-url') {
        if (argv.length < 2) {
            console.log('Usage: stream_info_helper.ts open-url <url>');
            process.exit(1);
        }
        openUrl(argv[1]);
        process.exit(0);
    } else {
        console.log(`Unknown action: ${action}`);
        process.exit(1);
    }
}

if (import.meta.main) {
    await main();
}
