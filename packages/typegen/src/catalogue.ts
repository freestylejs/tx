/**
 * A state's classes as typegen reads them from the `CatalogueSummary`: each class under the one key its fact gives
 * (keys-and-merging §3.1), and, for a functional class, its utility root and value. Typegen never classifies a class
 * itself; it only groups what knowledge decided.
 */
import {
    type AdmissionSignature,
    type CatalogueSummary,
    sortedUniqueUtf8,
    keyRoots,
    type KeyClassGroup,
    type KeyExample,
    keyClassGroups,
} from '@tailwind-x/model'
import { leadOf } from './text.ts'

/** A class's root and value: `bg-red-500` is `bg` + `red-500`, `-m-4` is `-m` + `4`, `shadow` is `shadow` alone. */
export interface ClassForm {
    readonly root: string
    readonly value: string | null
}

/** A catalogue class with its key and form. */
export interface CatalogueClass {
    readonly name: string
    readonly key: string
    readonly form: ClassForm | null
    readonly modifiers: readonly string[]
    readonly admission: AdmissionSignature | null
}

const NO_MODIFIERS: readonly string[] = Object.freeze([])

export class Catalogue {
    readonly summary: CatalogueSummary
    /** Every class with a key, in catalogue order. */
    readonly classes: readonly CatalogueClass[]
    /** The functional utility roots the summary records (negative ones as `-m`). */
    readonly roots: ReadonlySet<string>
    readonly #byKey = new Map<string, string[]>()
    readonly #byName = new Map<string, CatalogueClass>()
    readonly #rootAncestors = new Map<string, readonly string[]>()
    readonly #lead: string
    #groups: ReadonlyMap<string, readonly KeyClassGroup[]> | null = null
    #examples: ReadonlyMap<string, KeyExample> | null = null
    #keyRoots: ReturnType<typeof keyRoots> | null = null

    constructor(summary: CatalogueSummary) {
        this.summary = summary
        this.#lead = leadOf(summary.prefix)
        this.roots = new Set(
            summary.namespaces.map((namespace) => namespace.root)
        )
        for (const root of this.roots) {
            const ancestors: string[] = []
            for (let at = 1; at <= root.length; at++) {
                if (at < root.length && root[at] !== '-' && root[at] !== '/')
                    continue
                const prefix = root.slice(0, at)
                if (this.roots.has(prefix)) ancestors.push(prefix)
            }
            this.#rootAncestors.set(root, ancestors)
        }
        const classes: CatalogueClass[] = []
        for (const entry of summary.classes) {
            if (entry.key === null) continue
            const form = this.formOf(entry.name)
            const item: CatalogueClass = {
                name: entry.name,
                key: entry.key,
                form,
                admission:
                    entry.admission === undefined
                        ? null
                        : (summary.admissionSignatures[entry.admission] ??
                          null),
                modifiers:
                    entry.modifiers === null
                        ? NO_MODIFIERS
                        : (summary.modifierLists[entry.modifiers] ??
                          NO_MODIFIERS),
            }
            this.#byName.set(entry.name, item)
            classes.push(item)
            const list = this.#byKey.get(entry.key) ?? []
            list.push(entry.name)
            this.#byKey.set(entry.key, list)
        }
        this.classes = classes
        for (const [key, list] of this.#byKey)
            this.#byKey.set(key, sortedUniqueUtf8(list))
    }

    /** The model's functional roots, shared by variable and token probes. */
    get keyRoots(): ReturnType<typeof keyRoots> {
        return (this.#keyRoots ??= keyRoots(
            this.summary,
            (name) => this.#byName.get(name)?.form?.root ?? null
        ))
    }

    /** A key's class groups in doc order (`keyClassGroups`), none for a key without classes. */
    groupsOf(key: string): readonly KeyClassGroup[] {
        this.#groups ??= keyClassGroups(
            this.summary,
            (entry) => this.#byName.get(entry.name)?.form?.root ?? null
        )
        return this.#groups.get(key) ?? []
    }

    /** A key's example class and its declarations, from the summary. */
    exampleOf(key: string): KeyExample | undefined {
        this.#examples ??= new Map(
            this.summary.examples.map((example) => [example.key, example])
        )
        return this.#examples.get(key)
    }

    /** The classes of a key, in UTF-8 order. */
    classesOf(key: string): readonly string[] {
        return this.#byKey.get(key) ?? []
    }

    /** Whether a probe already has a catalogue class as its observation. */
    hasClass(name: string): boolean {
        return this.#byName.has(name)
    }

    /** The exact catalogue observation for a spelling, if listed. */
    classOf(name: string): CatalogueClass | undefined {
        return this.#byName.get(name)
    }

    /** A catalogue literal that can be written as a root and a value without a prefix. */
    literalFormOf(name: string): ClassForm | null {
        return this.#lead === '' ? (this.#byName.get(name)?.form ?? null) : null
    }

    /** Every root whose open form can overlap this candidate, including shorter roots and modifier bases. */
    matchingRoots(name: string, form: ClassForm | null): readonly string[] {
        const ancestors =
            form === null ? [] : (this.#rootAncestors.get(form.root) ?? [])
        let slash = name.indexOf(
            '/',
            this.#lead.length + (form?.root.length ?? 0)
        )
        if (slash < 0) return ancestors
        const roots = [...ancestors]
        for (; slash >= 0; slash = name.indexOf('/', slash + 1)) {
            const root = name.slice(this.#lead.length, slash)
            if (this.roots.has(root)) roots.push(root)
        }
        return roots
    }

    /** The longest root `name` (theme prefix aside) is or extends at a dash, or `null` for a static class. */
    formOf(name: string): ClassForm | null {
        const bare = name.startsWith(this.#lead)
            ? name.slice(this.#lead.length)
            : name
        let index = bare.length
        while (index > 0) {
            const root = bare.slice(0, index)
            if (this.roots.has(root))
                return {
                    root,
                    value: index === bare.length ? null : bare.slice(index + 1),
                }
            index = bare.lastIndexOf('-', index - 1)
        }
        return null
    }
}
