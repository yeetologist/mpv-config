/**
 * HTML entity decoding and small text helpers (equivalent to Python's html.unescape).
 */

const NAMED_ENTITIES: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    '#39': "'",
};

export function unescapeHtml(input: string): string {
    if (!input || !input.includes('&')) return input;
    return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z0-9]+);/g, (match, body: string) => {
        if (body.startsWith('#x') || body.startsWith('#X')) {
            const cp = Number.parseInt(body.slice(2), 16);
            return Number.isNaN(cp) ? match : String.fromCodePoint(cp);
        }
        if (body.startsWith('#')) {
            const cp = Number.parseInt(body.slice(1), 10);
            return Number.isNaN(cp) ? match : String.fromCodePoint(cp);
        }
        return NAMED_ENTITIES[body] ?? match;
    });
}
