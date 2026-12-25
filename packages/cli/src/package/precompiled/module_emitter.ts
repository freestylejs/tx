import { cssPathOf, emittedPathOf, relativeSpecifier } from './module_paths.ts'
import { moduleRequestsOf, prologueEnd, rewriteRequests } from './specifiers.ts'
import type { TypeStripper } from './type_stripper.ts'

/** What a module's precompiled JavaScript is made from. */
export interface EmitInput {
    readonly moduleId: string
    /** The module's residual (the app build's transform), TypeScript kept. */
    readonly code: string
    /** Whether the module applies classes: it then imports the entry's foundation CSS. */
    readonly appliesClasses: boolean
    /** Whether the module has its own CSS file. */
    readonly hasCss: boolean
    /** Each import specifier's packaged module (`moduleId`), or `null` when it leaves the project: the session's resolution. */
    readonly resolved: ReadonlyMap<string, string | null>
}

export interface EmittedModule {
    /** The JavaScript file, relative to the entry's directory. */
    readonly path: string
    readonly code: string
    /** Every bare specifier the module imports (`@tailwind-x/runtime/merge`, `react`). */
    readonly packages: readonly string[]
}

/** The entry's foundation CSS, relative to the entry's directory. */
export const FOUNDATION_FILE = 'foundation.css'

/**
 * A module's precompiled JavaScript: its residual with the types stripped and JSX kept, every specifier
 * the session resolved to a packaged module rewritten to that module's emitted file, and the CSS imports first (the
 * foundation when the module applies classes, then its own, after any directive prologue). No source map is made.
 */
export class PrecompiledModuleEmitter {
    readonly #stripper: TypeStripper

    constructor(stripper: TypeStripper) {
        this.#stripper = stripper
    }

    async emit(input: EmitInput): Promise<EmittedModule> {
        const target = emittedPathOf(input.moduleId)
        const stripped = await this.#stripper.strip(input.moduleId, input.code)
        const code = rewriteRequests(target, stripped, (specifier) => {
            const module = input.resolved.get(specifier)
            return module === null || module === undefined
                ? null
                : relativeSpecifier(target, emittedPathOf(module))
        })
        const cssImports = [
            ...(input.appliesClasses
                ? [relativeSpecifier(target, FOUNDATION_FILE)]
                : []),
            ...(input.hasCss
                ? [relativeSpecifier(target, cssPathOf(input.moduleId))]
                : []),
        ].map((specifier) => `import ${JSON.stringify(specifier)};\n`)
        const packages = moduleRequestsOf(target, code)
            .map((request) => request.specifier)
            .filter(
                (specifier) =>
                    !specifier.startsWith('.') && !specifier.startsWith('/')
            )
        // After the directive prologue, so `'use client'` stays the module's first statement.
        const at = prologueEnd(target, code)
        const head = at === 0 ? '' : `${code.slice(0, at)}\n`
        return {
            path: target,
            code:
                head + cssImports.join('') + code.slice(at).replace(/^\n/u, ''),
            packages: [...new Set(packages)],
        }
    }
}
