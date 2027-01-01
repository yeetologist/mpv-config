export function required<T>(value: T | undefined | null): T {
    if (value == null) throw new Error('Missing required value');
    return value;
}
