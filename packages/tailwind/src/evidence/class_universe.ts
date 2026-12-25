/**
 * The classes of a loaded state, as names (architecture §4.1). Tailwind registers utilities and compiles what their functions
 * take; `getClassList()` is its completion list, which names most of those classes and not all of them (`rounded`,
 * `filter-none`, `max-w-screen-md`), and some that print nothing. So a name here is a proposal: a class is a proposal
 * whose compile emits CSS (`CatalogueCompiler`).
 *
 * Proposals come from Tailwind alone: its list, every registered static utility, every functional root with no value,
 * and, per root, the values its own compile takes besides the listed ones (`RootValueRecord`): the theme keys of the
 * namespaces it looks a value up in, and the words its function compares a value with. Nothing here parses or compiles
 * a class, so an outline that names the universe spoils no later capture (`theme_reads.ts`).
 */
import type { RootValueRecord } from '@tailwind-x/model'
import type { TwDesignSystem } from '../child/design_system.ts'
import { themeValues } from './state_records.ts'

/** Class names as Tailwind parses them, each with the modifiers Tailwind lists for it. */
export type ClassList = ReturnType<TwDesignSystem['getClassList']>

type ClassInfo = ClassList[number][1]

const NO_MODIFIERS: ClassInfo = { modifiers: [] }

export class ClassUniverse {
    readonly #ds: TwDesignSystem
    readonly #rootValues: readonly RootValueRecord[]
    readonly #themeValues = new Map<string, readonly string[]>()
    #proposals: ClassList | null = null

    /** `rootValues`: what Level 1 learned of its roots (`rootValuesOf`), the same for every project of an install. */
    constructor(ds: TwDesignSystem, rootValues: readonly RootValueRecord[]) {
        this.#ds = ds
        this.#rootValues = rootValues
    }

    /**
     * Every proposal, each name once: Tailwind's list in its own order, then the others. `getClassList()` and the
     * registry name a class without the theme prefix, while a candidate parses only with it (`prefix(tw)`: `tw:p-4`,
     * `tw:md:p-4`): every name here is the parseable one.
     */
    proposals(): ClassList {
        this.#proposals ??= this.#propose()
        return this.#proposals
    }

    #propose(): ClassList {
        // A list can name a class twice; a name's last entry is the one whose modifiers count.
        const names = new Map<string, ClassInfo>(this.#ds.getClassList())
        const add = (name: string): void => {
            if (!names.has(name)) names.set(name, NO_MODIFIERS)
        }
        for (const name of this.#ds.utilities.keys('static')) add(name)
        const roots = new Set(this.#ds.utilities.keys('functional'))
        for (const root of roots) add(root)
        for (const record of this.#rootValues) {
            if (!roots.has(record.root)) continue
            for (const namespace of record.namespaces)
                for (const value of this.#valuesOf(namespace))
                    add(`${record.root}-${value}`)
            for (const word of record.words) add(`${record.root}-${word}`)
        }
        const prefix = this.#ds.theme.prefix
        return [...names].map(
            ([name, info]) =>
                [prefix ? `${prefix}:${name}` : name, info] as const
        )
    }

    /** One namespace's theme values, read once. */
    #valuesOf(namespace: string): readonly string[] {
        let values = this.#themeValues.get(namespace)
        if (values === undefined) {
            values = themeValues(this.#ds, [namespace])
            this.#themeValues.set(namespace, values)
        }
        return values
    }
}
