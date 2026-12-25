/**
 * Value sets that several roots share in full (the colour palette), written once in `forms.d.ts` and expanded by
 * TypeScript into the same literals: a root whose catalogue classes are exactly `<root>-<value>` for every value of a
 * shared set is rendered `` `<root>-${Set}` ``.
 */
import { compareUtf8 } from '@tailwind-x/model'
import type { Catalogue, ClassForm } from './catalogue.ts'
import { literalUnion } from './text.ts'

const MINIMUM_SET = 8

class SharedValues {
    readonly identity: string
    readonly values: readonly string[]
    #members: ReadonlySet<string> | undefined
    #literal: string | undefined

    constructor(identity: string) {
        this.identity = identity
        this.values = identity.split('\u0000')
    }

    get members(): ReadonlySet<string> {
        return (this.#members ??= new Set(this.values))
    }

    get literal(): string {
        return (this.#literal ??= literalUnion(this.values))
    }
}

/** Identical literal sets have one representation across ordinary and contract declarations. */
export class ValueSetPool {
    readonly #sets = new Map<string, SharedValues>()

    intern(values: readonly string[]): SharedValues {
        const identity = values.join('\u0000')
        let set = this.#sets.get(identity)
        if (set === undefined) {
            set = new SharedValues(identity)
            this.#sets.set(identity, set)
        }
        return set
    }
}

type LiteralCatalogue = Pick<Catalogue, 'classesOf' | 'literalFormOf'>

export class ValueSets {
    readonly sets: readonly SharedValues[]
    readonly #literals: ReadonlyMap<string, readonly string[]>
    readonly #forms = new Map<string, readonly (ClassForm | null)[]>()
    /** By key, root → index of the shared set it takes. */
    readonly #chosen = new Map<string, Map<string, number>>()

    constructor(
        catalogue: LiteralCatalogue,
        keys: readonly string[],
        pool: ValueSetPool
    ) {
        this.#literals = new Map(
            keys.map((key) => [key, catalogue.classesOf(key)])
        )
        const byKeyRoot = new Map<string, Map<string, string[]>>()
        const counts = new Map<SharedValues, number>()
        const candidates = new Map<readonly string[], SharedValues>()
        for (const [key, names] of this.#literals) {
            const roots = new Map<string, string[]>()
            const forms = names.map((name) => catalogue.literalFormOf(name))
            this.#forms.set(key, forms)
            for (const form of forms) {
                if (!form || form.value === null) continue
                let list = roots.get(form.root)
                if (list === undefined) roots.set(form.root, (list = []))
                list.push(form.value)
            }
            // The catalogue's classes are already sorted; removing a common prefix preserves value order.
            for (const values of roots.values()) {
                if (values.length < MINIMUM_SET) continue
                const set = pool.intern(values)
                candidates.set(values, set)
                counts.set(set, (counts.get(set) ?? 0) + 1)
            }
            byKeyRoot.set(key, roots)
        }
        this.sets = [...counts]
            .filter(([, count]) => count > 1)
            .map(([set]) => set)
            .sort((left, right) => compareUtf8(left.identity, right.identity))
        const sharedIndices = new Map(
            this.sets.map((set, index) => [set, index])
        )
        // An exact shared set is already the largest possible choice.
        // Only other roots need the subset search.
        for (const [key, roots] of byKeyRoot) {
            const byRoot = new Map<string, number>()
            for (const [root, values] of roots) {
                if (values.length < MINIMUM_SET) continue
                const candidate = candidates.get(values)
                const exact =
                    candidate === undefined
                        ? undefined
                        : sharedIndices.get(candidate)
                if (exact !== undefined) {
                    byRoot.set(root, exact)
                    continue
                }
                const own = candidate?.members ?? new Set(values)
                let best = -1
                let size = 0
                for (const [index, set] of this.sets.entries()) {
                    if (set.members.size > own.size || set.members.size <= size)
                        continue
                    if (set.values.every((value) => own.has(value))) {
                        best = index
                        size = set.members.size
                    }
                }
                if (best >= 0) byRoot.set(root, best)
            }
            this.#chosen.set(key, byRoot)
        }
    }

    /** The union a key's catalogue literals render to, shared sets factored. */
    render(key: string): string {
        const names = this.#literals.get(key) ?? []
        const chosen = this.#chosen.get(key)
        if (chosen === undefined || chosen.size === 0)
            return literalUnion(names)
        const templates = new Map<number, string[]>()
        for (const [root, index] of chosen) {
            let list = templates.get(index)
            if (list === undefined) templates.set(index, (list = []))
            list.push(root)
        }
        const forms = this.#forms.get(key)
        const direct = names.filter((_name, at) => {
            const form = forms?.[at]
            if (!form || form.value === null) return true
            const index = chosen.get(form.root)
            return (
                index === undefined ||
                !this.sets[index]?.members.has(form.value)
            )
        })
        const parts = [
            ...direct.map((value) => JSON.stringify(value)),
            ...[...templates]
                .sort(([left], [right]) => left - right)
                .map(
                    ([index, rootList]) =>
                        `\`\${${rootList
                            .sort(compareUtf8)
                            .map((root) => JSON.stringify(root))
                            .join(' | ')}}-\${TxValueSet${index}}\``
                ),
        ]
        return parts.length === 0 ? 'never' : parts.join(' | ')
    }
}
