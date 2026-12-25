import type { ValueItem, VariantEntry } from '@tailwind-x/frontend'
import { authoringKeyName, nearestName } from '@tailwind-x/model'
import { literalOf } from './candidate.ts'
import type { ModuleDiagnostics } from './diagnostics.ts'
import type { FactAnswer, FactSource, StateFacts, UsedClass } from './facts.ts'
import type { ItemMaterializer, Materialized } from './items.ts'
import type { WriteSite } from './style_walk.ts'

/** Where a class stands: what every diagnostic of it carries. */
interface ClassFields {
    readonly styleName: string
    readonly key: string
    readonly variantPath: readonly string[]
}

type Written = Materialized & { readonly kind: 'candidate' }
type Problem = Materialized & { readonly kind: 'problem' }
type Refused = FactAnswer & { readonly ok: false }

/**
 * What a style's author is told about a variant key or a class, with the fix: the nearest variant of the state, the
 * class to write instead, the key a class belongs to, or the raw form of a class no generated type lists. Every fix is
 * in the author's own spelling.
 */
export class StyleProblems {
    readonly #facts: FactSource
    readonly #state: StateFacts
    readonly #items: ItemMaterializer
    readonly #facadeName: (module: string) => string

    /** `facadeName`: the local name of the `tx` object in a module. */
    constructor(
        facts: FactSource,
        state: StateFacts,
        items: ItemMaterializer,
        facadeName: (module: string) => string
    ) {
        this.#facts = facts
        this.#state = state
        this.#items = items
        this.#facadeName = facadeName
    }

    /** TX1101: a `$name` key the state has no variant for, with the nearest one. */
    unknownVariant(
        entry: VariantEntry,
        site: WriteSite,
        styleName: string,
        diagnostics: ModuleDiagnostics
    ): void {
        const nearest = nearestName(entry.name, this.#state.variantNames)
        diagnostics.add(
            'TX1101',
            `Unknown variant $${entry.name}: your Tailwind has no variant written $${entry.name}.`,
            entry.nameRange,
            {
                styleName,
                variantPath: [...site.path, entry.name],
                ...(nearest === undefined
                    ? {}
                    : { suggestedResolution: `Did you mean $${nearest}?` }),
            }
        )
    }

    /** An item that makes no class; of a string of several classes, each one that belongs to another key says which. */
    notOneClass(
        problem: Problem,
        item: ValueItem,
        fields: ClassFields,
        diagnostics: ModuleDiagnostics
    ): void {
        const elsewhere = this.#items
            .parts(item, fields.variantPath)
            .flatMap(({ written, candidate }) => {
                const answer = this.#facts.fact(candidate)
                if (!answer?.ok) return []
                return authoringKeyName(answer.used.fact.key) === fields.key
                    ? []
                    : [`${written} ${placement(answer.used)}.`]
            })
        diagnostics.add(problem.code, problem.message, problem.range, {
            ...fields,
            ...(elsewhere.length === 0
                ? {}
                : { suggestedResolution: elsewhere.join(' ') }),
        })
    }

    /** A class Tailwind does not take: TX1202, with the nearest class of the key, or TX1201. */
    refused(
        answer: Refused,
        literal: Written,
        fields: ClassFields,
        diagnostics: ModuleDiagnostics
    ): void {
        const candidate = literal.candidate
        if (!answer.unavailable) {
            diagnostics.add(
                'TX1201',
                `"${candidate}" is not a utility of your Tailwind: ${answer.reason}`,
                literal.range,
                { ...fields, candidate }
            )
            return
        }
        const found = answer.nearest.find(({ key }) => key === fields.key)
        const nearest =
            found === undefined
                ? null
                : literalOf(
                      fields.variantPath,
                      found.candidate,
                      this.#state.prefix
                  )
        diagnostics.add(
            'TX1202',
            `"${candidate}" is not in your Tailwind's catalog: ${answer.reason}.${nearest === null ? '' : ` Did you mean "${nearest}"?`}`,
            literal.range,
            {
                ...fields,
                candidate,
                ...(nearest === null ? {} : { suggestedResolution: nearest }),
            }
        )
    }

    /** A class under a key that is not its own: TX1204 under utilities, TX1203 under any other key. */
    wrongKey(
        used: UsedClass,
        literal: Written,
        fields: ClassFields,
        diagnostics: ModuleDiagnostics
    ): void {
        diagnostics.add(
            fields.key === 'utilities' ? 'TX1204' : 'TX1203',
            `"${used.candidate}" ${placement(used)}.`,
            literal.range,
            {
                ...fields,
                candidate: used.candidate,
                suggestedResolution: authoringKeyName(used.fact.key),
            }
        )
    }

    /**
     * TX1214 (warning): a class string whose whole spelling is a base that no generated type lists. A spelling with a
     * variant, an important mark, a modifier, a number or brackets has an open type of its own; a raw class is the fix.
     */
    unlisted(
        item: ValueItem,
        answer: FactAnswer & { readonly ok: true },
        module: string,
        literal: Written,
        fields: ClassFields,
        diagnostics: ModuleDiagnostics
    ): void {
        const { used } = answer
        if (!answer.unlisted || item.kind !== 'class') return
        if (item.value !== used.base) return
        const name = JSON.stringify(item.value)
        diagnostics.add(
            'TX1214',
            `${name} is a class of ${fields.key}, but the generated types do not list it: TypeScript rejects the string.`,
            literal.range,
            {
                ...fields,
                candidate: used.candidate,
                suggestedResolution: `Write ${this.#facadeName(module)}.css.raw(${name}).`,
            }
        )
    }
}

/** What the class sets and the key to write it under. */
function placement(used: UsedClass): string {
    const own = authoringKeyName(used.fact.key)
    return own === 'utilities'
        ? 'has no key: write it under utilities'
        : `sets ${used.fact.properties.join(', ')}: write it under ${own}`
}
