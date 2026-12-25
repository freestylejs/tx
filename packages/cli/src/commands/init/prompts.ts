import type { InitAnswers, InitPrompter } from './init_answers.ts'

/** The two `@clack/prompts` calls `tx init` uses; tests inject their own. */
export interface ClackPort {
    text(options: {
        readonly message: string
        readonly initialValue: string
    }): Promise<string | symbol>
    isCancel(value: unknown): value is symbol
}

/** `@clack/prompts`, loaded on the first question only: no other command, and no run off a terminal, loads it. */
export function loadClack(): Promise<ClackPort> {
    return import('@clack/prompts').then((clack) => ({
        text: (options) => clack.text(options),
        isCancel: (value: unknown): value is symbol => clack.isCancel(value),
    }))
}

/**
 * The three questions of `tx init` on a terminal (getting-started, "Initialize"), each with the default a run off a
 * terminal takes. Cancelling any of them (Ctrl-C, Escape) answers `null`: init exits 1 and writes nothing.
 */
export class ClackPrompter implements InitPrompter {
    readonly #load: () => Promise<ClackPort>

    constructor(load: () => Promise<ClackPort> = loadClack) {
        this.#load = load
    }

    async answers(defaults: InitAnswers): Promise<InitAnswers | null> {
        const clack = await this.#load()
        const ask = async (message: string, initialValue: string) => {
            const value = await clack.text({ message, initialValue })
            if (clack.isCancel(value)) return null
            // An answer cleared to nothing takes the default, as a run off a terminal does.
            const answer = String(value).trim()
            return answer === '' ? initialValue : answer
        }
        const cssPath = await ask('CSS input path', defaults.cssPath)
        if (cssPath === null) return null
        const includePattern = await ask(
            'Source include pattern',
            defaults.includePattern
        )
        if (includePattern === null) return null
        const outputPath = await ask('CSS output path', defaults.outputPath)
        if (outputPath === null) return null
        return { cssPath, includePattern, outputPath }
    }
}
