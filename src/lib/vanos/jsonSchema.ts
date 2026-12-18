/**
 * The part of JSON Schema (2020-12) the VANOS estimate file's schema uses — and nothing more.
 *
 * Why not a library. The schema is written in OpenWAM and checked there with Python's `jsonschema`;
 * TUNER vendors a byte-identical copy (verify:vanos) and checks the same file with this. The schema's
 * own description lists the keywords it allows, so the two validators read it the same way by
 * construction: type, const, enum, required, properties, additionalProperties, items, minItems,
 * maxItems, minimum, maximum, pattern, $defs and local $ref. A keyword outside that list is REFUSED
 * rather than skipped — a schema that grew a keyword this file ignores would otherwise pass files the
 * Python side rejects, which is the one failure a shared schema exists to prevent.
 */

export type JsonSchema = { [key: string]: unknown };

const KNOWN = new Set([
    '$schema', '$id', 'title', 'description', '$defs', '$ref',
    'type', 'const', 'enum', 'required', 'properties', 'additionalProperties', 'items',
    'minItems', 'maxItems', 'minimum', 'maximum', 'pattern',
]);

function typeOf(v: unknown): string {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
    return typeof v;
}

function typeMatches(v: unknown, want: string): boolean {
    const got = typeOf(v);
    return got === want || (want === 'number' && got === 'integer');
}

function equal(a: unknown, b: unknown): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Every place the value breaks the schema, as `path: what`. Empty means valid. Stops collecting at
 * `limit` so a file that is wrong everywhere does not produce a list nobody reads.
 */
export function validate(value: unknown, root: JsonSchema, limit = 20): string[] {
    const errors: string[] = [];
    const resolve = (ref: string): JsonSchema => {
        const m = /^#\/\$defs\/([A-Za-z0-9_]+)$/.exec(ref);
        const defs = root.$defs as Record<string, JsonSchema> | undefined;
        if (!m || !defs || !defs[m[1]]) throw new Error(`schema: unresolvable $ref ${ref}`);
        return defs[m[1]];
    };
    const walk = (v: unknown, s: JsonSchema, path: string): void => {
        if (errors.length >= limit) return;
        for (const k of Object.keys(s)) if (!KNOWN.has(k)) throw new Error(`schema: keyword "${k}" at ${path} is not one this validator reads`);
        if (typeof s.$ref === 'string') { walk(v, resolve(s.$ref), path); return; }
        const fail = (what: string) => { errors.push(`${path || '/'}: ${what}`); };

        if (s.type !== undefined) {
            const types = Array.isArray(s.type) ? s.type as string[] : [s.type as string];
            if (!types.some(t => typeMatches(v, t))) { fail(`expected ${types.join(' or ')}, got ${typeOf(v)}`); return; }
        }
        if ('const' in s && !equal(v, s.const)) fail(`must be ${JSON.stringify(s.const)}`);
        if (Array.isArray(s.enum) && !s.enum.some(e => equal(v, e))) fail(`must be one of ${s.enum.map(e => JSON.stringify(e)).join(', ')}`);

        if (typeof v === 'number') {
            if (typeof s.minimum === 'number' && v < s.minimum) fail(`below ${s.minimum}`);
            if (typeof s.maximum === 'number' && v > s.maximum) fail(`above ${s.maximum}`);
        }
        if (typeof v === 'string' && typeof s.pattern === 'string' && !new RegExp(s.pattern, 'u').test(v)) {
            fail(`does not match ${s.pattern}`);
        }
        if (Array.isArray(v)) {
            if (typeof s.minItems === 'number' && v.length < s.minItems) fail(`fewer than ${s.minItems} items`);
            if (typeof s.maxItems === 'number' && v.length > s.maxItems) fail(`more than ${s.maxItems} items`);
            if (s.items && typeof s.items === 'object') v.forEach((x, i) => walk(x, s.items as JsonSchema, `${path}/${i}`));
        }
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
            const o = v as Record<string, unknown>;
            const props = (s.properties ?? {}) as Record<string, JsonSchema>;
            if (Array.isArray(s.required)) for (const k of s.required as string[]) if (!(k in o)) fail(`missing "${k}"`);
            for (const [k, x] of Object.entries(o)) {
                if (k in props) walk(x, props[k], `${path}/${k}`);
                else if (s.additionalProperties === false) fail(`"${k}" is not allowed`);
                else if (s.additionalProperties && typeof s.additionalProperties === 'object') {
                    walk(x, s.additionalProperties as JsonSchema, `${path}/${k}`);
                }
            }
        }
    };
    walk(value, root, '');
    return errors;
}
