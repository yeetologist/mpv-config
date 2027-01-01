import * as schema from '../lib/schema.ts';
export function parseLooseJson(text: string): unknown {
    try {
        return schema.parse(text);
    } catch {}
    const normalized = text.replace(/'/g, '"').replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":');
    try {
        return schema.parse(normalized);
    } catch {
        return undefined;
    }
}
