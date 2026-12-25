/**
 * Evidence extraction (architecture §4.1): one pass over a loaded design system. Pure given the design system; it runs inside
 * the user-code host, and tests run it in-process on the edge installs.
 *
 * Order matters: every class is compiled with its theme reads first, and ordered after, because `getClassOrder`
 * compiles and Tailwind caches each class's first compile (`theme_reads.ts`).
 */
import type {
    RootValueRecord,
    TailwindEvidence,
    TailwindPackageRecord,
} from '@tailwind-x/model'
import type { TwDesignSystem } from '../child/design_system.ts'
import { CatalogueCompiler, type CompileStats, emitsCss } from './catalogue.ts'
import { ClassOrder } from './class_order.ts'
import { ClassUniverse } from './class_universe.ts'
import { digestRecord } from './digest.ts'
import { stateFieldsOf } from './outline.ts'
import { rootValuesOf } from './root_values.ts'
import { variantRecords } from './variant_reads.ts'

export { IncompleteEvidenceError } from './class_ast.ts'
export { CatalogueCompiler, compileClasses } from './catalogue.ts'
export { ClassOrder } from './class_order.ts'
export { outlineOf } from './outline.ts'

export interface Extraction {
    readonly evidence: TailwindEvidence
    readonly stats: CompileStats
}

export interface ExtractOptions {
    /**
     * The evidence digest when the evidence is a pure function of a known key: Level 1's store key digest (architecture
     * §4.3). Without it the digest hashes the evidence itself, as a project state's must.
     */
    readonly digest?: string
    /** What Level 1 learned of its roots; without it they are learned from this design system, as Level 1's are. */
    readonly rootValues?: readonly RootValueRecord[]
}

export function extractEvidence(
    ds: TwDesignSystem,
    tailwind: TailwindPackageRecord,
    options: ExtractOptions = {}
): Extraction {
    const rootValues = options.rootValues ?? rootValuesOf(ds)
    const classList = new ClassUniverse(ds, rootValues).proposals()
    const compiler = new CatalogueCompiler(ds, { classList })
    const compiled = compiler.compile(classList.map(([name]) => name))
    const classes = compiled.filter(emitsCss)
    const positions = new ClassOrder(ds).positions(
        classes.map((entry) => entry.name)
    )
    const state = stateFieldsOf(ds, tailwind)
    const body = {
        ...state,
        predictable: state.predictable && compiler.capturesThemeReads,
        catalogue: classes.map((entry) => {
            const position = positions.get(entry.name) ?? null
            return {
                ...entry,
                order: position === null ? null : position.toString(),
            }
        }),
        modifierLists: compiler.modifierLists,
        attempts: compiled
            .filter((entry) => !emitsCss(entry))
            .map(({ name, themeKeys, themeNamespaces }) => ({
                name,
                themeKeys,
                themeNamespaces,
            })),
        rootValues: [...rootValues],
        // After every class's capture and order: a variant probe compiles nothing a class compile reads.
        variants: variantRecords(ds),
    }
    return {
        evidence: { ...body, digest: options.digest ?? digestRecord(body) },
        stats: compiler.stats,
    }
}
