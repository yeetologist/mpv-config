/**
 * Lenient JSON for JD-scraped script objects: JDownloader's JavaScriptEngineFactory.jsonToJavaObject accepts single
 * quotes and bare keys, so fall back to a quoted-key rewrite when strict JSON.parse fails.
 */
export function parseLooseJson(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        // fall through to the lenient rewrite
    }
    const normalized = text.replace(/'/g, '"').replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":');
    try {
        return JSON.parse(normalized);
    } catch {
        return undefined;
    }
}
