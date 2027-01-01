export function parseLooseJson(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
    }
    const normalized = text.replace(/'/g, '"').replace(/([{,]\s*)([A-Za-z_]\w*)\s*:/g, '$1"$2":');
    try {
        return JSON.parse(normalized);
    } catch {
        return undefined;
    }
}
