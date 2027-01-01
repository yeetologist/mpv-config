import * as v from 'valibot';

export {
    array,
    exactOptional as optional,
    type GenericSchema as Schema,
    type InferInput as Input,
    lazy,
    nullable,
    picklist,
    union,
} from 'valibot';

export const text = v.string();
export const number = v.pipe(v.number(), v.finite());
export const boolean = v.boolean();
export const unknown = v.unknown();

export function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function recordSchema<S extends v.GenericSchema>(fields: S) {
    return v.custom<v.InferInput<S>>((value) => isRecord(value) && v.is(fields, value));
}

export function object<const E extends v.ObjectEntries>(fields: E) {
    return recordSchema(v.object(fields));
}

export function dictionary<S extends v.GenericSchema>(entry: S) {
    return v.custom<Record<string, v.InferInput<S>>>(
        (value) => isRecord(value) && Object.values(value).every((item) => v.is(entry, item)),
    );
}

export function tryRead<S extends v.GenericSchema>(value: unknown, expected: S): v.InferInput<S> | undefined {
    return v.is(expected, value) ? value : undefined;
}

export function read<S extends v.GenericSchema>(value: unknown, expected: S): v.InferInput<S> {
    if (!v.is(expected, value)) throw new TypeError('Invalid response shape');
    return value;
}

export function parse(text: string): unknown {
    return JSON.parse(text);
}

export async function response(source: Request | Response): Promise<unknown> {
    return source.json();
}

export function validItems<S extends v.GenericSchema>(value: unknown, expected: S): v.InferInput<S>[] {
    if (!Array.isArray(value)) return [];
    return value.filter((item: unknown): item is v.InferInput<S> => v.is(expected, item));
}
