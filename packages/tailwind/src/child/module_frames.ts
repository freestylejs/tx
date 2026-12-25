import { fileURLToPath } from 'node:url'

/** How many frames are searched for the evaluating module, as before: deeper stacks fall back to async ownership. */
const FRAMES = 64

/**
 * Finds the module whose top-level code is on the stack. V8 places the enclosing function of a script's own top-level
 * code at its first position (1:1), and every function starts after it, so an unnamed frame enclosed at 1:1 is a
 * module's top level and an anonymous function never is: ESM, CommonJS, type-stripped and minified files alike. No
 * parse is needed.
 */
export class ModuleFrames {
    readonly #files = new Set<string>()

    record(file: string): void {
        this.#files.add(file)
    }

    /** The innermost recorded module evaluating its top level on the current stack, or `null`. */
    current(): string | null {
        for (const site of callSites()) {
            const name = site.getFunctionName()
            if (name !== null && name !== '') continue
            if (
                site.getEnclosingLineNumber() !== 1 ||
                site.getEnclosingColumnNumber() !== 1
            )
                continue
            // `eval` and native frames have no file.
            const script = site.getFileName()
            if (!script) continue
            const file = script.startsWith('file:')
                ? fileURLToPath(script)
                : script
            if (this.#files.has(file)) return file
        }
        return null
    }

    /**
     * Every recorded module with code on the current stack, innermost first, each once, up to the first one under
     * `boundary` (the library that called them).
     */
    callers(boundary: string | null): string[] {
        const out: string[] = []
        for (const site of callSites()) {
            const script = site.getFileName()
            if (!script) continue
            const file = script.startsWith('file:')
                ? fileURLToPath(script)
                : script
            if (!this.#files.has(file)) continue
            if (boundary !== null && file.startsWith(boundary)) break
            if (!out.includes(file)) out.push(file)
        }
        return out
    }
}

/** The stack as V8 call sites; the process's `prepareStackTrace` and stack limit are restored before anything runs. */
function callSites(): readonly NodeJS.CallSite[] {
    const prepare = Error.prepareStackTrace
    const limit = Error.stackTraceLimit
    const holder: { stack?: NodeJS.CallSite[] } = {}
    try {
        Error.prepareStackTrace = (_error, sites) => sites
        Error.stackTraceLimit = FRAMES
        Error.captureStackTrace(holder, callSites)
        return holder.stack ?? []
    } finally {
        Error.prepareStackTrace = prepare
        Error.stackTraceLimit = limit
    }
}
