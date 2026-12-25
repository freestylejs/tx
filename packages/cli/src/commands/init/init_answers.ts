/** The three questions `tx init` asks on a terminal (getting-started, "Initialize"). */
export interface InitAnswers {
    readonly cssPath: string
    readonly includePattern: string
    readonly outputPath: string
}

export const DEFAULT_INIT_ANSWERS: InitAnswers = {
    cssPath: './src/styles.css',
    includePattern: './src/**/*.{ts,tsx}',
    // Not `dist`: bundlers own and empty that directory, and a stray stylesheet there would be deployed or deleted
    // with the bundle.
    outputPath: './tx-build/styles.css',
}

/** Where `tx init` gets its answers: `null` when the developer cancelled. */
export interface InitPrompter {
    answers(defaults: InitAnswers): Promise<InitAnswers | null>
}

/** A run that is not interactive takes every default. */
export class DefaultAnswers implements InitPrompter {
    answers(defaults: InitAnswers): Promise<InitAnswers> {
        return Promise.resolve({ ...defaults })
    }
}
