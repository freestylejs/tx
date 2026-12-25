/**
 * A JSON Schema (2020-12) checker for the keywords `diagnostics.schema.json` uses, so every JSON document a test sees is
 * validated against the shipped schema: `$ref` (local), `type`, `const`, `enum`, `required`, `properties`,
 * `additionalProperties: false`, `items`, `minimum`, `maxItems`, `minLength`, `pattern`, `dependentRequired`. An
 * unknown keyword fails, so the schema cannot grow past what is checked.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

type Schema = Readonly<Record<string, unknown>>

const KNOWN = new Set([
    '$schema',
    '$id',
    '$defs',
    '$ref',
    'title',
    'description',
    'type',
    'const',
    'enum',
    'required',
    'properties',
    'additionalProperties',
    'items',
    'minimum',
    'maxItems',
    'minLength',
    'pattern',
    'dependentRequired',
])

export const SCHEMA_FILE = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../core/diagnostics.schema.json'
)

export const REPORT_SCHEMA: Schema = JSON.parse(
    readFileSync(SCHEMA_FILE, 'utf8')
) as Schema

const typeOf = (value: unknown): string =>
    value === null
        ? 'null'
        : Array.isArray(value)
          ? 'array'
          : Number.isInteger(value)
            ? 'integer'
            : typeof value

const matchesType = (value: unknown, type: string) =>
    type === 'number' ? typeof value === 'number' : typeOf(value) === type

/** Every violation of `schema` by `value`, as `<path>: <reason>`; empty when it validates. */
export function schemaErrors(
    value: unknown,
    schema: Schema = REPORT_SCHEMA,
    root: Schema = REPORT_SCHEMA,
    at = '$'
): string[] {
    const errors: string[] = []
    for (const keyword of Object.keys(schema))
        if (!KNOWN.has(keyword))
            errors.push(`${at}: unchecked keyword ${keyword}`)
    if (typeof schema.$ref === 'string') {
        const name = schema.$ref.replace(/^#\/\$defs\//u, '')
        const target = (root.$defs as Record<string, Schema>)[name]
        if (!target) return [...errors, `${at}: unknown $ref ${schema.$ref}`]
        return [...errors, ...schemaErrors(value, target, root, at)]
    }
    if (schema.type !== undefined) {
        const types = Array.isArray(schema.type) ? schema.type : [schema.type]
        if (!types.some((type) => matchesType(value, type as string)))
            return [
                ...errors,
                `${at}: ${typeOf(value)} is not ${types.join('|')}`,
            ]
    }
    if (
        'const' in schema &&
        JSON.stringify(value) !== JSON.stringify(schema.const)
    )
        errors.push(`${at}: not ${JSON.stringify(schema.const)}`)
    if (Array.isArray(schema.enum) && !schema.enum.includes(value as never))
        errors.push(
            `${at}: ${JSON.stringify(value)} not in ${JSON.stringify(schema.enum)}`
        )
    if (typeof value === 'string') {
        if (
            typeof schema.minLength === 'number' &&
            value.length < schema.minLength
        )
            errors.push(`${at}: shorter than ${schema.minLength}`)
        if (
            typeof schema.pattern === 'string' &&
            !new RegExp(schema.pattern, 'u').test(value)
        )
            errors.push(
                `${at}: ${JSON.stringify(value)} does not match ${schema.pattern}`
            )
    }
    if (
        typeof value === 'number' &&
        typeof schema.minimum === 'number' &&
        value < schema.minimum
    )
        errors.push(`${at}: below ${schema.minimum}`)
    if (Array.isArray(value)) {
        if (
            typeof schema.maxItems === 'number' &&
            value.length > schema.maxItems
        )
            errors.push(`${at}: more than ${schema.maxItems} items`)
        if (schema.items)
            value.forEach((item, index) =>
                errors.push(
                    ...schemaErrors(
                        item,
                        schema.items as Schema,
                        root,
                        `${at}[${index}]`
                    )
                )
            )
    }
    if (typeOf(value) === 'object') {
        const object = value as Record<string, unknown>
        const properties = (schema.properties ?? {}) as Record<string, Schema>
        for (const name of (schema.required ?? []) as string[])
            if (!(name in object)) errors.push(`${at}: missing ${name}`)
        for (const [name, inner] of Object.entries(object)) {
            if (properties[name])
                errors.push(
                    ...schemaErrors(
                        inner,
                        properties[name],
                        root,
                        `${at}.${name}`
                    )
                )
            else if (schema.additionalProperties === false)
                errors.push(`${at}: unexpected ${name}`)
        }
        for (const [name, needs] of Object.entries(
            (schema.dependentRequired ?? {}) as Record<string, string[]>
        ))
            if (name in object)
                for (const need of needs)
                    if (!(need in object))
                        errors.push(`${at}: ${name} needs ${need}`)
    }
    return errors
}
