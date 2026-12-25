/**
 * A module's residual and its source map (architecture §5, §8): the compiler's edits applied to the committed text, with the
 * runtime import where the module takes it. A plain module takes it at its end, as the compiler's `applyEdits` writes
 * it; an embedded frontend's file (Vue, Svelte, Astro, MDX) takes it inside its module code, so the file stays valid for
 * the framework compiler.
 */
import {
    type Edit,
    type RuntimeModule,
    runtimeImports,
} from '@tailwind-x/compiler'
import { embeddedImportSite } from '@tailwind-x/frontend'
import { residualWithMap, type SourceMapV3 } from './source_map.ts'

/** What a host serves for a module: its residual, and the map back to the file (`null` when nothing changed). */
export interface ResidualModule {
    readonly code: string
    readonly map: SourceMapV3 | null
}

export function residualOf(
    file: string,
    text: string,
    program: {
        readonly edits: readonly Edit[]
        readonly runtime: readonly RuntimeModule[]
    }
): ResidualModule {
    if (program.edits.length === 0 && program.runtime.length === 0)
        return { code: text, map: null }
    const statement = runtimeImports(program.runtime)
    const site =
        program.runtime.length > 0
            ? (embeddedImportSite(file, text, statement) ?? {
                  offset: text.length,
                  text: `\n${statement}\n`,
              })
            : null
    const edits = site
        ? [
              ...program.edits,
              {
                  range: [site.offset, site.offset] as const,
                  parts: [site.text],
              },
          ]
        : program.edits
    return residualWithMap(file, text, edits)
}
