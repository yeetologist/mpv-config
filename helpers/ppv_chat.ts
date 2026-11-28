// Run by Bun directly (bun helpers/ppv_chat.ts <uri_or_stream_id> <events_ndjson_path>)
// Connects to ppv.st's read-only chat WebSocket and appends normalized NDJSON events for mpv.
import { appendFileSync, writeFileSync } from 'node:fs';

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const API_ENDPOINTS = ['https://api.ppv.st/api/streams', 'https://api.ppv.cx/api/streams'];

interface RawSubstream {
    id?: number | string;
    uri_name?: string;
}

interface RawStream {
    id?: number | string;
    uri_name?: string;
    substreams?: RawSubstream[];
}

interface RawCategory {
    streams?: RawStream[];
}

interface ApiStreamsResponse {
    streams?: RawCategory[];
}

interface RawChatMessage {
    uuid?: string;
    username?: string;
    message?: string;
    color?: string;
    badges?: unknown;
    admin?: boolean | number;
    system_user_id?: number | string;
}

interface RawWsPayload {
    prefill?: RawChatMessage[];
    message?: string;
    uuid?: string;
    username?: string;
    color?: string;
    badges?: unknown;
    admin?: boolean | number;
    system_user_id?: number | string;
    viewers?: number | string;
    pinned?: RawChatMessage | null;
    delete?: string | number;
    type?: string;
}

interface NormalizedMessage {
    uuid: string;
    username: string;
    color: string;
    badges: string[];
    admin: boolean;
    system_user_id: string;
    text: string;
}

const target = (process.argv[2] ?? '').trim();
const outPath = (process.argv[3] ?? '').trim();

if (!target || !outPath) {
    process.stderr.write('Usage: bun ppv_chat.ts <uri_name_or_stream_id> <events_ndjson_path>\n');
    process.exit(1);
}

function emit(event: Record<string, unknown>): void {
    try {
        appendFileSync(outPath, `${JSON.stringify(event)}\n`, 'utf8');
    } catch {
        // Ignore transient write errors if mpv cleaned up the file on exit
    }
}

function normalizeMessage(raw: RawChatMessage): NormalizedMessage | null {
    if (typeof raw.message !== 'string' || raw.message.length === 0) return null;
    const rawColor = typeof raw.color === 'string' ? raw.color.replace(/^#/, '').trim() : '';
    const color = /^[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor.toLowerCase() : '';
    const badges = Array.isArray(raw.badges) ? raw.badges.filter((b): b is string => typeof b === 'string') : [];
    return {
        uuid: typeof raw.uuid === 'string' ? raw.uuid : '',
        username: typeof raw.username === 'string' && raw.username.trim() ? raw.username.trim() : 'anon',
        color,
        badges,
        admin: Boolean(raw.admin),
        system_user_id:
            raw.system_user_id !== undefined && raw.system_user_id !== null ? String(raw.system_user_id) : '',
        text: raw.message.replace(/\r?\n/g, ' '),
    };
}

async function resolveStreamId(uriOrId: string): Promise<string | null> {
    if (/^\d+$/.test(uriOrId)) return uriOrId;

    const cleanTarget = uriOrId.replace(/^\/+|\/+$/g, '');
    for (const endpoint of API_ENDPOINTS) {
        try {
            const resp = await fetch(endpoint, {
                headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
                signal: AbortSignal.timeout(8000),
            });
            if (!resp.ok) continue;
            const data = (await resp.json()) as ApiStreamsResponse;
            for (const cat of data.streams ?? []) {
                for (const stream of cat.streams ?? []) {
                    const parentId = stream.id !== undefined ? String(stream.id) : null;
                    if (!parentId) continue;
                    const uri = (stream.uri_name ?? '').replace(/^\/+|\/+$/g, '');
                    if (uri === cleanTarget) return parentId;
                    for (const sub of stream.substreams ?? []) {
                        const subUri = (sub.uri_name ?? '').replace(/^\/+|\/+$/g, '');
                        if (subUri === cleanTarget) return parentId;
                    }
                }
            }
        } catch {
            // Try fallback endpoint
        }
    }
    return null;
}

let activeWs: WebSocket | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let lastUuid = '';
let stopping = false;

function shutdown(): void {
    stopping = true;
    if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
    if (activeWs) {
        try {
            activeWs.close();
        } catch {
            // ignore
        }
        activeWs = null;
    }
    process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

function connect(channelId: string, isReconnect: boolean): void {
    if (stopping) return;
    emit({ type: 'status', status: 'connecting' });

    const qs = isReconnect && lastUuid ? `&reconnect=${encodeURIComponent(lastUuid)}` : '';
    const url = `wss://ws.television.st/chat?channel=${encodeURIComponent(channelId)}${qs}`;
    const ws = new WebSocket(url);
    activeWs = ws;

    ws.onopen = () => {
        if (stopping) {
            ws.close();
            return;
        }
        emit({ type: 'status', status: 'connected' });
        ws.send(JSON.stringify({ session_id: '' }));
    };

    ws.onmessage = (event) => {
        if (stopping) return;
        let payload: RawWsPayload;
        try {
            payload = JSON.parse(String(event.data)) as RawWsPayload;
        } catch {
            return;
        }

        if (payload.viewers !== undefined && payload.viewers !== null) {
            const count = Number(payload.viewers);
            if (!Number.isNaN(count)) {
                emit({ type: 'viewers', count });
            }
        }

        if (payload.pinned !== undefined) {
            const pinned = payload.pinned ? normalizeMessage(payload.pinned) : null;
            emit({ type: 'pinned', message: pinned });
        }

        if (Array.isArray(payload.prefill)) {
            for (const item of payload.prefill) {
                const msg = normalizeMessage(item);
                if (msg) {
                    if (msg.uuid) lastUuid = msg.uuid;
                    emit({ type: 'msg', message: msg });
                }
            }
        }

        if (typeof payload.message === 'string' && payload.message.length > 0) {
            const msg = normalizeMessage(payload);
            if (msg) {
                if (msg.uuid) lastUuid = msg.uuid;
                emit({ type: 'msg', message: msg });
            }
        }

        if (payload.delete !== undefined && payload.delete !== null && payload.type === 'message') {
            const delStr = String(payload.delete);
            emit({
                type: 'delete',
                target: delStr,
                by: /^\d+$/.test(delStr) ? 'user_id' : 'uuid',
            });
        }
    };

    ws.onerror = () => {
        if (!stopping) {
            emit({ type: 'status', status: 'disconnected' });
        }
    };

    ws.onclose = () => {
        activeWs = null;
        if (stopping) return;
        emit({ type: 'status', status: 'disconnected' });
        reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            connect(channelId, true);
        }, 5000);
    };
}

async function main(): Promise<void> {
    try {
        writeFileSync(outPath, '', 'utf8');
    } catch {
        process.exit(1);
    }

    emit({ type: 'status', status: 'connecting', detail: 'Resolving channel...' });
    const channelId = await resolveStreamId(target);
    if (!channelId) {
        emit({ type: 'status', status: 'error', detail: 'Stream chat channel not found' });
        process.exit(1);
    }

    connect(channelId, false);
}

main();
