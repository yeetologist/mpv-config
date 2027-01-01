export interface ResolverResult {
    success: boolean;
    error?: string;
    [key: string]: unknown;
}

export async function runWithDeadline<T extends ResolverResult>(
    fn: () => Promise<T>,
    seconds: number,
    label: string,
): Promise<T | { success: false; error: string }> {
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
            return { success: false, error: `${label} returned no result` };
        }
        return value;
    } catch (err) {
        if (timer) clearTimeout(timer);
        const msg = err instanceof Error ? err.message : String(err);
        return { success: false, error: `${label} crashed: ${msg}` };
    }
}
