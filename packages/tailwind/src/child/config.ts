/**
 * `tx.config.ts` evaluation (architecture §6): the module runs in the user-code host, with Node's own type stripping for
 * TypeScript, and its default export must be data. A value JSON cannot carry is a config failure naming its path.
 */
import { pathToFileURL } from 'node:url'
import { HostFailureError } from './state.ts'

export async function loadConfig(file: string): Promise<unknown> {
    let loaded: { default?: unknown }
    try {
        loaded = (await import(pathToFileURL(file).href)) as {
            default?: unknown
        }
    } catch (error) {
        throw new HostFailureError(
            'config-failed',
            `${file} failed to load: ${error instanceof Error ? error.message : String(error)}`
        )
    }
    if (!('default' in loaded))
        throw new HostFailureError(
            'config-failed',
            `${file} has no default export`
        )
    const problem = unserializable(loaded.default, '$')
    if (problem !== null)
        throw new HostFailureError(
            'config-not-serializable',
            `${file}: ${problem} cannot be serialized; tx.config values must be data`
        )
    return loaded.default
}

/** The first value under `value` JSON cannot carry exactly, as `<path> (<kind>)`; `null` when there is none. */
export function unserializable(value: unknown, at: string): string | null {
    if (
        value === null ||
        typeof value === 'string' ||
        typeof value === 'boolean'
    )
        return null
    if (typeof value === 'number')
        return Number.isFinite(value) ? null : `${at} (non-finite number)`
    if (typeof value !== 'object') return `${at} (${typeof value})`
    if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index += 1) {
            const problem = unserializable(value[index], `${at}[${index}]`)
            if (problem !== null) return problem
        }
        return null
    }
    const prototype = Object.getPrototypeOf(value) as unknown
    if (prototype !== Object.prototype && prototype !== null)
        return `${at} (${(value as object).constructor?.name ?? 'object'} instance)`
    for (const [key, item] of Object.entries(value)) {
        const problem = unserializable(item, `${at}.${key}`)
        if (problem !== null) return problem
    }
    return null
}
