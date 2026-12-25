/**
 * What the resolver child inherits from the host process: a filtered copy of its Node flags and an explicit
 * environment (architecture §6). Ported from main `tailwind-adapter/src/current_resolution.ts`; the flag grammar is Node's
 * (src/node_options-inl.h).
 */

/**
 * Flags the child never receives. Bootstrap hooks and preloads run host code while Node starts. An inspector would
 * listen a second time or wait for a debugger. The test runner, a watcher and a script to evaluate or print give the
 * process an entry of its own, which Node refuses beside the child's `--eval`. An env file or a config file would bring
 * back the environment the child is denied.
 */
const WITHHELD_FLAGS: ReadonlySet<string> = new Set([
    '--require',
    '-r',
    '--import',
    '--loader',
    '--experimental-loader',
    '--eval',
    '-e',
    '--print',
    '-p',
    '--debug-port',
    '--experimental-config-file',
    '--experimental-default-config-file',
])
const WITHHELD_PREFIXES: readonly string[] = [
    '--inspect',
    '--test',
    '--experimental-test',
    '--watch',
    '--env-file',
]

function optionName(token: string): string {
    const [name] = token.split('=', 1) as [string]
    return name.startsWith('--')
        ? `--${name.slice(2).replaceAll('_', '-')}`
        : name
}

function isWithheld(token: string): boolean {
    const name = optionName(token)
    return (
        WITHHELD_FLAGS.has(name) ||
        WITHHELD_PREFIXES.some((prefix) => name.startsWith(prefix))
    )
}

const isOption = (token: string): boolean =>
    token.length > 1 && token.startsWith('-')

/**
 * Options grouped with their separate values, as Node's parser takes them: an option written without `=` takes at
 * most the next token, which never starts with `-`. Any other token is an operand in a group of its own.
 */
function optionGroups(tokens: readonly string[]): string[][] {
    const groups: string[][] = []
    for (const token of tokens) {
        const last = groups.at(-1)
        if (
            last?.length === 1 &&
            isOption(last[0]!) &&
            !last[0]!.includes('=') &&
            !isOption(token)
        )
            last.push(token)
        else groups.push([token])
    }
    return groups
}

/** The host's flags without the withheld ones and the values they take. */
export function withoutWithheldFlags(execArgv: readonly string[]): string[] {
    return optionGroups(execArgv)
        .filter((group) => !isWithheld(group[0]!))
        .flat()
}

/** The resolution flags of the host: `--conditions` / `-C` values in order, and `--preserve-symlinks`. */
export function resolutionFlags(execArgv: readonly string[]): {
    conditions: string[]
    preserveSymlinks: boolean
} {
    const conditions: string[] = []
    let preserveSymlinks = false
    for (const group of optionGroups(withoutWithheldFlags(execArgv))) {
        const [token] = group as [string, ...string[]]
        const name = optionName(token)
        if (name === '--conditions' || name === '-C') {
            const value = token.includes('=')
                ? token.slice(token.indexOf('=') + 1)
                : group[1]
            if (value !== undefined && value !== '') conditions.push(value)
        } else if (name === '--preserve-symlinks') {
            preserveSymlinks = true
        }
    }
    return { conditions, preserveSymlinks }
}

/** The only environment variables the child receives: it never sees `NODE_PATH`, `NODE_OPTIONS` or anything else. */
export const CHILD_ENVIRONMENT_KEYS = [
    'PATH',
    'HOME',
    'TMPDIR',
    'NODE_COMPILE_CACHE',
] as const

export function childEnvironment(
    env: Readonly<Record<string, string | undefined>>
): Record<string, string> {
    const result: Record<string, string> = {}
    for (const key of CHILD_ENVIRONMENT_KEYS) {
        const value = env[key]
        if (value !== undefined) result[key] = value
    }
    return result
}
