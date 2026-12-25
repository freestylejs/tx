/**
 * Script-order advice: a `build` or `typecheck` script that runs `tsc` before anything has
 * prepared TX's types fails on the missing-types marker in a fresh clone. `tx init` and `tx doctor` print the advice
 * `likely needs: "tx prepare && <script>"`; TX never edits the script.
 */

/** The scripts whose order is advised on. */
const ADVISED_SCRIPTS = ['build', 'typecheck'] as const

/** Type checkers that read TX's prepared types: `tsc`, and `vue-tsc` (create-vite's Vue template: `vue-tsc -b && vite build`). */
const TYPE_CHECKERS: ReadonlySet<string> = new Set(['tsc', 'vue-tsc'])

/** Hosts whose TX plugin prepares types before it builds. */
const PREPARING_HOSTS: ReadonlySet<string> = new Set([
    'vite',
    'next',
    'webpack',
])

/** `tx` commands that prepare types. */
const PREPARING_TX_COMMANDS: ReadonlySet<string> = new Set([
    'prepare',
    'check',
    'build',
    'package',
])

/** Runners that start the tool named after them. */
const RUNNERS: ReadonlySet<string> = new Set(['npx', 'bunx', 'pnpx', 'yarn'])

/** `<manager> exec <tool>` and `bun x <tool>` run the tool too. */
const EXEC_RUNNERS: ReadonlySet<string> = new Set(['pnpm', 'npm', 'bun'])

const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/u

export class ScriptOrder {
    /** The advice lines for a manifest's `scripts`, in script order; none for anything but an object. */
    advice(scripts: unknown): readonly string[] {
        if (
            scripts === null ||
            typeof scripts !== 'object' ||
            Array.isArray(scripts)
        )
            return []
        const advice: string[] = []
        for (const name of ADVISED_SCRIPTS) {
            const script = (scripts as Record<string, unknown>)[name]
            if (typeof script === 'string' && this.runsTscFirst(script))
                advice.push(
                    `scripts.${name} runs tsc before tailwind-x prepares its types; likely needs: "tx prepare && ${script}"`
                )
        }
        return advice
    }

    /**
     * Whether the first command that matters is `tsc` or `vue-tsc`: one that runs before any `tx
     * prepare|check|build|package` and before any vite, next or webpack command. A script named through another
     * script (`npm run x`) is not followed.
     */
    runsTscFirst(script: string): boolean {
        for (const command of script.split(/&&|\|\||[;|&\n]/u)) {
            const [tool, subcommand] = toolOf(command)
            if (tool !== undefined && TYPE_CHECKERS.has(tool)) return true
            if (tool !== undefined && PREPARING_HOSTS.has(tool)) return false
            if (tool === 'tx' && PREPARING_TX_COMMANDS.has(subcommand ?? ''))
                return false
        }
        return false
    }
}

/** The tool a shell command runs and its first argument. */
function toolOf(
    command: string
): readonly [string | undefined, string | undefined] {
    const words = command
        .trim()
        .split(/\s+/u)
        .filter((word) => word !== '')
    let index = 0
    while (index < words.length) {
        const word = words[index]!
        if (ENV_ASSIGNMENT.test(word) || word === 'cross-env') index += 1
        else if (RUNNERS.has(word)) index += 1
        else if (
            EXEC_RUNNERS.has(word) &&
            (words[index + 1] === 'exec' || words[index + 1] === 'x')
        )
            index += 2
        else if (word.startsWith('-') && index > 0) index += 1
        else break
    }
    const tool = words[index]
    return [tool?.split('/').at(-1), words[index + 1]]
}
