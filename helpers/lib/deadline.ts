/**
 * Hard wall-clock deadline for a resolver's main work.
 *
 * mpv's subprocess command has no timeout option, and an on_load hook blocks the
 * player until the helper exits. Every helper wraps its main resolution in
 * runWithDeadline so a wedged site or hung socket can never freeze mpv indefinitely,
 * and stdout always receives `{"success": false, "error": ...}` with exit code 0.
 */

export interface ResolverResult {
    success: boolean;
    error?: string;
    [key: string]: unknown;
}

export async function runWithDeadline<T extends ResolverResult>(
    fn: () => Promise<T>,
    seconds: number,
    label: string,
): Promise<T> {
    const ms = Math.max(100, Math.round(seconds * 1000));
    let timer: ReturnType<typeof setTimeout> | null = null;

    const timeoutPromise = new Promise<never>(() => {
        timer = setTimeout(() => {
            process.stdout.write(
                `${JSON.stringify({ success: false, error: `${label} timed out after ${seconds}s` })}\n`,
            );
            process.exit(0);
        }, ms);
    });

    try {
        const value = await Promise.race([fn(), timeoutPromise]);
        if (timer) clearTimeout(timer);
        if (!value) {
            return { success: false, error: `${label} returned no result` } as T;
        }
        return value;
    } catch (err) {
        if (timer) clearTimeout(timer);
        const msg = err instanceof Error ? err.message : String(err);
        return { success: false, error: `${label} crashed: ${msg}` } as T;
    }
}
