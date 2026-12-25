/**
 * Test support: runs a compiled module with the real runtime injected (`@tailwind-x/runtime/merge`, `/recipe` and `/theme` under
 * their residual locals), so a test reads what the emitted residual actually computes. Its exports by name.
 */
import * as merge from '@tailwind-x/runtime/merge'
import * as recipe from '@tailwind-x/runtime/recipe'
import * as theme from '@tailwind-x/runtime/theme'
import { RUNTIME_MODULES } from '../../index.ts'

export type Exports = Readonly<Record<string, unknown>>

export function execute(text: string): Exports {
    const names = [...text.matchAll(/^export const (\w+)/gmu)].map(
        (match) => match[1]!
    )
    const body = text
        .replace(/^import \* as \w+ from .*$/gmu, '')
        .replaceAll(/^export const /gmu, 'const ')
    // oxlint-disable-next-line no-new-func -- execute the actual residual with the real runtime injected.
    const run = new Function(
        RUNTIME_MODULES.merge.local,
        RUNTIME_MODULES.recipe.local,
        RUNTIME_MODULES.theme.local,
        `${body}\nreturn { ${names.join(', ')} }`
    ) as (merge: unknown, recipe: unknown, theme: unknown) => Exports
    return run(merge, recipe, theme)
}
