/**
 * Loads `<mpv-root>/.env` into process.env regardless of current working directory.
 * Existing OS/CLI environment variables always take precedence over `.env`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

let loaded = false;

export function loadEnv(): void {
    if (loaded) return;
    loaded = true;

    const envPath = join(dirname(dirname(dirname(import.meta.path))), '.env');
    if (!existsSync(envPath)) return;

    try {
        for (const rawLine of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
            const line = rawLine.trim();
            if (!line || line.startsWith('#')) continue;
            const eq = line.indexOf('=');
            if (eq <= 0) continue;
            const key = line.slice(0, eq).trim();
            let val = line.slice(eq + 1).trim();
            if (
                (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
                (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
            ) {
                val = val.slice(1, -1);
            }
            if (key && process.env[key] === undefined) {
                process.env[key] = val;
            }
        }
    } catch {
        // ignore unreadable .env
    }
}

loadEnv();
