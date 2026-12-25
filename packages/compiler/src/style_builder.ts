import type { ClassesNode, StyleNode, WriteEntry } from '@tailwind-x/frontend'
import {
    assignmentKey,
    authoringKeyName,
    directionGroupOf,
    isKeyName,
    type KeyAdmission,
    ResidualCodec,
} from '@tailwind-x/model'
import type { MergeAssignment, MergeClass } from '@tailwind-x/runtime/merge'
import type { ModuleDiagnostics } from './diagnostics.ts'
import type { EvidenceSink, StyleOrigin } from './evidence.ts'
import type { ArbitraryLiteralCheck } from './arbitrary_literals.ts'
import type { FactSource, StateFacts, UsedClass } from './facts.ts'
import type { ItemMaterializer } from './items.ts'
import {
    mergeNoting,
    type PlacedClass,
    reportBundleCollisions,
    UNBEATEN_RESOLUTION,
    unbeatenMessage,
} from './merge_notes.ts'
import type { StyleProblems } from './style_problems.ts'
import type { StyleWalker, WriteSite } from './style_walk.ts'

/** The Style Contract a style is certified against (keys-and-merging §6): its name, and what its keys admit. */
export interface StylePolicy {
    readonly name: string
    readonly admission: KeyAdmission
}

/**
 * One style object → its handle's bundles (keys-and-merging §4.1, §4.6, §4.7).
 * Each field write becomes one assignment per path (its classes' variants and
 * target), in write order; `$name` nesting and a variant prefix in a value give
 * the same path, and a spread puts a style's written fields at its place. The
 * assignments merge once, through the runtime's `mergeAssignments`, so a
 * handle keeps its surviving fields in write order. Diagnostics locate in the
 * module that wrote the entry (a spread style's own module), except a
 * contract's refusal of a spread class: it locates at the spread, since the
 * spread style is valid on its own.
 */
export class StyleBuilder {
    readonly #facts: FactSource
    readonly #codec: ResidualCodec
    readonly #walker: StyleWalker
    readonly #items: ItemMaterializer
    readonly #problems: StyleProblems
    readonly #diagnosticsOf: (module: string) => ModuleDiagnostics
    readonly #evidence: EvidenceSink | null
    /** Set under `strict.disableArbitraryLiteral` (TX1208). */
    readonly #arbitrary: ArbitraryLiteralCheck | null
    /** The style being built: its declaring module and origin, while its walk records evidence. */
    #building: { module: string; origin: StyleOrigin } | null = null

    constructor(
        facts: FactSource,
        state: StateFacts,
        walker: StyleWalker,
        items: ItemMaterializer,
        problems: StyleProblems,
        diagnosticsOf: (module: string) => ModuleDiagnostics,
        evidence: EvidenceSink | null = null,
        arbitrary: ArbitraryLiteralCheck | null = null
    ) {
        this.#facts = facts
        this.#codec = new ResidualCodec(state.variantTargets)
        this.#walker = walker
        this.#items = items
        this.#problems = problems
        this.#diagnosticsOf = diagnosticsOf
        this.#evidence = evidence
        this.#arbitrary = arbitrary
    }

    /**
     * The surviving bundles of `style` written in `module`, named `styleName` in diagnostics. Under a `policy` every
     * class must be admitted by the contract's keys, on every path.
     */
    build(
        module: string,
        style: StyleNode,
        styleName: string,
        policy: StylePolicy | null = null,
        origin: StyleOrigin | null = null
    ): MergeAssignment[] {
        const outer = this.#building
        this.#building = origin === null ? null : { module, origin }
        try {
            return this.#build(module, style, styleName, policy)
        } finally {
            this.#building = outer
        }
    }

    #build(
        module: string,
        style: StyleNode,
        styleName: string,
        policy: StylePolicy | null
    ): MergeAssignment[] {
        const writes: Write[] = []
        this.#walker.walk(module, style.entries, {
            write: (entry, site) => {
                const write = this.#write(entry, site, styleName, policy)
                if (write) writes.push(write)
            },
            unknownVariant: (entry, site) =>
                this.#problems.unknownVariant(
                    entry,
                    site,
                    styleName,
                    this.#diagnosticsOf(site.module)
                ),
            refuse: (at, code, message, range, fields) =>
                this.#diagnosticsOf(at).add(code, message, range, {
                    ...fields,
                    styleName,
                }),
        })
        const assignments = writes.flatMap((write) => write.assignments)
        const { merged, unbeaten } = mergeNoting(assignments)
        this.#reportWithoutEffect(
            writes,
            merged,
            new Set(unbeaten.map((pair) => pair.earlier)),
            styleName
        )
        this.#reportUnbeaten(writes, unbeaten, styleName)
        return merged
    }

    /**
     * TX1213 (info): a later field's class only narrows an earlier field's, but the stylesheet order is not certified,
     * so the earlier class is removed whole. A spread style's class is meant to be replaced: never reported.
     */
    #reportUnbeaten(
        writes: readonly Write[],
        unbeaten: ReturnType<typeof mergeNoting>['unbeaten'],
        styleName: string
    ): void {
        if (unbeaten.length === 0) return
        const writeOf = new Map<MergeClass, Write>()
        for (const write of writes)
            for (const assignment of write.assignments)
                for (const value of assignment[1]) writeOf.set(value, write)
        for (const pair of unbeaten) {
            const earlier = writeOf.get(pair.earlier)
            const later = writeOf.get(pair.later)
            if (!earlier || !later || earlier.site.spread) continue
            this.#diagnosticsOf(later.site.module).add(
                'TX1213',
                unbeatenMessage(pair),
                later.entry.range,
                {
                    styleName,
                    key: later.entry.key,
                    candidate: pair.later[0],
                    suggestedResolution: UNBEATEN_RESOLUTION,
                }
            )
        }
    }

    #write(
        entry: WriteEntry,
        site: WriteSite,
        styleName: string,
        policy: StylePolicy | null
    ): Write | null {
        const key = entry.key
        const diagnostics = this.#diagnosticsOf(site.module)
        if (key !== 'utilities' && !isKeyName(key)) {
            // A directional CSS property names the key that holds its direction (keys-and-merging §3.2).
            const group = directionGroupOf(key)
            diagnostics.add(
                'TX1209',
                group === null
                    ? `"${key}" is not a key: write each class under the CSS property it sets.`
                    : `"${key}" is not a key: write its classes under ${group}, and the class keeps the direction.`,
                entry.keyRange,
                { styleName, key }
            )
            return null
        }
        const classes = this.#classes(
            entry.value,
            key,
            site,
            styleName,
            diagnostics,
            policy
        )
        const values = entry.value.values
        if (this.#building !== null)
            this.#evidence?.write(
                this.#building.module,
                this.#building.origin,
                {
                    key,
                    range: entry.range,
                    module: site.module,
                    path: site.path,
                },
                classes.map((placed) => {
                    const literalItem = values.find(
                        (item) =>
                            item.kind === 'class' &&
                            item.range[0] === placed.range[0] &&
                            item.range[1] === placed.range[1]
                    )
                    return {
                        used: placed.used,
                        literal:
                            literalItem?.kind === 'class'
                                ? literalItem.literal
                                : null,
                    }
                })
            )
        if (classes.length > 1 && values.length > 1)
            reportBundleCollisions(
                classes,
                this.#facts.order(
                    this.#items.bundle(site.module, values, site.path, key)
                ),
                diagnostics,
                { styleName, key, variantPath: site.path }
            )
        return {
            entry,
            site,
            assignments: this.#assignments(
                classes.map((placed) => placed.used),
                key
            ),
        }
    }

    /** The classes of a value that are valid under `key`, each with its fact (items materialized, keys-and-merging §5). */
    #classes(
        value: ClassesNode,
        key: string,
        site: WriteSite,
        styleName: string,
        diagnostics: ModuleDiagnostics,
        policy: StylePolicy | null
    ): PlacedClass[] {
        const classes: PlacedClass[] = []
        const path = site.path
        // A contract checks what a spread brings in where the spread is written: the spread style is valid on its own.
        const spread =
            site.spread === null
                ? null
                : {
                      diagnostics: this.#diagnosticsOf(site.spread.module),
                      range: site.spread.range,
                  }
        const policyDiagnostics = spread?.diagnostics ?? diagnostics
        const fromSpread =
            spread === null ? '' : ' It comes from the style spread here.'
        for (const item of value.values) {
            const fields = { styleName, key, variantPath: path }
            if (policy && this.#items.readsVariable(site.module, item)) {
                policyDiagnostics.add(
                    'TX1305',
                    `Contract ${policy.name} takes no tx.css.variable(): its values are checked at build time.${fromSpread}`,
                    spread?.range ?? item.range,
                    {
                        ...fields,
                        suggestedResolution:
                            'Use a class or a token in contract.style({...}), and bind run-time values in the component.',
                    }
                )
                continue
            }
            const literal = this.#items.materialize(
                site.module,
                item,
                path,
                key
            )
            if (literal.kind === 'none') continue
            if (literal.kind === 'problem') {
                this.#problems.notOneClass(literal, item, fields, diagnostics)
                continue
            }
            const candidate = literal.candidate
            if (
                item.kind === 'class' &&
                this.#arbitrary?.refuses(literal, fields, diagnostics)
            )
                continue
            const answer = this.#facts.fact(candidate)
            if (answer === undefined)
                throw new Error(
                    `the facts of "${candidate}" were not loaded before compiling`
                )
            if (!answer.ok) {
                this.#problems.refused(answer, literal, fields, diagnostics)
                continue
            }
            const used = answer.used
            const own = authoringKeyName(used.fact.key)
            if (
                used.fact.key.kind === 'utilities' &&
                used.fact.key.reason === 'marker' &&
                used.variants.length > 0
            ) {
                diagnostics.add(
                    'TX1205',
                    `The marker "${used.base}" cannot take a variant: write it at the style's root.`,
                    literal.range,
                    { ...fields, candidate }
                )
                continue
            }
            if (own !== key) {
                this.#problems.wrongKey(used, literal, fields, diagnostics)
                continue
            }
            if (
                policy &&
                this.#refused(
                    policy,
                    used,
                    spread?.range ?? literal.range,
                    fields,
                    policyDiagnostics,
                    fromSpread
                )
            )
                continue
            this.#problems.unlisted(
                item,
                answer,
                site.module,
                literal,
                fields,
                diagnostics
            )
            classes.push({ used, range: literal.range })
        }
        return classes
    }

    /**
     * Reports why the contract does not admit a class (TX1105, TX1301, TX1302, TX1304); `false` when it does. `note`
     * ends each message (where a spread brought the class in).
     */
    #refused(
        policy: StylePolicy,
        used: UsedClass,
        range: readonly [number, number],
        fields: {
            styleName: string
            key: string
            variantPath: readonly string[]
        },
        diagnostics: ModuleDiagnostics,
        note: string
    ): boolean {
        const candidate = used.candidate
        const at = { ...fields, candidate }
        const variantTarget = used.variantTarget
        // A variant that applies globally cannot be tied to the element at all (TX1105).
        if (variantTarget !== null && !variantTarget.includes('&')) {
            diagnostics.add(
                'TX1105',
                `Contract ${policy.name} takes no global or opaque variant: "${candidate}" applies under ${variantTarget}, which is not the element.${note}`,
                range,
                {
                    ...at,
                    suggestedResolution:
                        'Use a state, responsive, media, container or theme variant, or move the selector into the component.',
                }
            )
            return true
        }
        const refusal =
            variantTarget === null
                ? policy.admission.refusal(used.fact)
                : { code: 'TX1302' as const, target: variantTarget }
        if (refusal === null) return false
        switch (refusal.code) {
            case 'TX1301':
                diagnostics.add(
                    'TX1301',
                    `Contract ${policy.name} does not allow ${refusal.property}: "${candidate}" sets it.${note}`,
                    range,
                    {
                        ...at,
                        suggestedResolution: `Add ${refusal.key} to the contract's keys, or style ${refusal.property} in the component.`,
                    }
                )
                break
            case 'TX1302':
                diagnostics.add(
                    'TX1302',
                    `Contract ${policy.name} styles the element itself; "${candidate}" targets ${refusal.target}.${note}`,
                    range,
                    {
                        ...at,
                        suggestedResolution:
                            'Style that element in the component, or give it a style of its own.',
                    }
                )
                break
            case 'TX1304':
                diagnostics.add(
                    'TX1304',
                    `Contract ${policy.name} allows keys, and "${candidate}" is a utilities class.${note}`,
                    range,
                    {
                        ...at,
                        suggestedResolution:
                            "Keep utilities classes and group/peer markers on the component's own style.",
                    }
                )
                break
        }
        return true
    }

    /**
     * One assignment per path of the value's classes (§4.7): grouped by their
     * variants and target, in first-met order. Markers are append-only
     * assignments of their own (key `null`).
     */
    #assignments(
        classes: readonly UsedClass[],
        key: string
    ): MergeAssignment[] {
        const groups = new Map<string, UsedClass[]>()
        const assignments: MergeAssignment[] = []
        for (const used of classes) {
            if (
                used.fact.key.kind === 'utilities' &&
                used.fact.key.reason === 'marker'
            ) {
                assignments.push([null, [this.#class(used)]])
                continue
            }
            const id = JSON.stringify([used.variants, used.fact.target])
            const group = groups.get(id)
            if (group) group.push(used)
            else groups.set(id, [used])
        }
        for (const group of groups.values()) {
            const first = group[0]!
            const name =
                key === 'utilities'
                    ? assignmentKey(
                          first.fact.key,
                          group.map((used) => used.base)
                      )
                    : key
            assignments.push([
                this.#codec.key(first.fact, first.variants, name),
                group.map((used) => this.#class(used)),
            ])
        }
        return assignments
    }

    #class(used: UsedClass): MergeClass {
        return [
            used.candidate,
            this.#codec.cells(used.fact, used.variants),
            this.#codec.flags(used.flags, used.important),
        ]
    }

    /**
     * TX1212 (info): an explicit field that a later field of the same object removes entirely. A field a spread
     * brought in is meant to be replaced by the keys written after it, so it is never reported; nor is one an
     * uncertified narrowing removed (`unbeaten`: TX1213 says why).
     */
    #reportWithoutEffect(
        writes: readonly Write[],
        merged: readonly MergeAssignment[],
        unbeaten: ReadonlySet<MergeClass>,
        styleName: string
    ): void {
        const surviving = new Set(merged.flatMap((assignment) => assignment[1]))
        for (const [index, write] of writes.entries()) {
            const classes = write.assignments.flatMap(
                (assignment) => assignment[1]
            )
            if (
                write.site.spread ||
                classes.length === 0 ||
                classes.some(
                    (value) => surviving.has(value) || unbeaten.has(value)
                )
            )
                continue
            const keys = new Set(
                write.assignments.map((assignment) => assignment[0])
            )
            const bases = cellBases(write)
            const later = writes
                .slice(index + 1)
                .find(
                    (other) =>
                        other.assignments.some((assignment) =>
                            keys.has(assignment[0])
                        ) ||
                        [...cellBases(other)].some((base) => bases.has(base))
                )
            this.#diagnosticsOf(write.site.module).add(
                'TX1212',
                later === undefined
                    ? `"${write.entry.key}" has no effect.`
                    : `"${write.entry.key}" has no effect: the later field "${later.entry.key}" replaces it.`,
                write.entry.range,
                { styleName, key: write.entry.key }
            )
        }
    }
}

interface Write {
    readonly entry: WriteEntry
    readonly site: WriteSite
    readonly assignments: readonly MergeAssignment[]
}

/** The cells a write's classes touch, writing mode and link marks removed. */
function cellBases(write: Write): Set<string> {
    const bases = new Set<string>()
    for (const assignment of write.assignments)
        for (const value of assignment[1])
            for (const cell of value[1])
                bases.add(cell.replace(/(?:@\d|~)$/u, ''))
    return bases
}
