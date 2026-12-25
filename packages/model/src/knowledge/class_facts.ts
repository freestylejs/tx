import {
    CellUnions,
    declarationCells,
    isLinkValue,
    normalizedCells,
    unionCells,
} from '../keys/cells.ts'
import {
    type AuthoringKey,
    authoringKey,
    type KeyDeclaration,
    keyProperties,
    propertyDeclarations,
    rootValueProperties,
} from '../keys/key_rule.ts'
import { canonicalProperty } from '../keys/properties.ts'
import { sortedUniqueUtf8 } from '../text/utf8.ts'
import { certifiedDefaults } from './certified_defaults.ts'
import {
    classDeclarations,
    type Declaration,
    effectiveImportance,
    referencedVariables,
} from './declarations.ts'
import type { CatalogueClass } from './evidence.ts'
import { rememberRankSafety } from './rank_safety.ts'
import type { VariableFacts } from './variable_graph.ts'

/**
 * Class facts (architecture §4.2): the one constructor of a class's key, target,
 * properties, declarations and cells. The compiler, typegen and linker read
 * these; none of them decides a key or a cell.
 */

/** A declaration a class writes, as merging and contracts read it. */
export interface FactDeclaration {
    /** Canonical CSS-in-JS name, or the custom property. */
    readonly property: string
    readonly value: string
    readonly important: boolean
    /** `''` for the element, else the other element's selector. */
    readonly target: string
    /** The at-rules and element selectors it applies under at its target, `''` for none (`Declaration.condition`). */
    readonly condition: string
    /** Its value only reads helper variables (keys-and-merging §4.2). */
    readonly link: boolean
    /** The normalized physical write or link cells, before target qualification. */
    readonly cells: readonly string[]
    /** For a custom property: the CSS properties that read it at its target. */
    readonly readers: readonly string[]
}

/** Why a declaration is absent from a class fact's emitted declarations. */
export type OmissionReason = 'certified-default' | 'unread-custom-property'

/** A declaration excluded while the model builds a class fact. */
export interface FactOmission {
    /** Canonical CSS-in-JS name, or the custom property. */
    readonly property: string
    readonly value: string
    readonly important: boolean
    readonly reason: OmissionReason
}

/** The cells a class writes at one target, before path qualification. */
export interface TargetCells {
    readonly target: string
    readonly cells: readonly string[]
}

export interface ClassFact {
    readonly candidate: string
    readonly key: AuthoringKey
    /** Effective priority of the emitted declarations; null means mixed and uncertified. */
    readonly important: boolean | null
    /** The target of the key: `''` for the element, else a selector (§3.1 step 3). */
    readonly target: string
    /** Its properties at its target (§3.1 step 4), in CSS order. */
    readonly properties: readonly string[]
    /** What it writes after the existing exclusions; see `omitted` for those. */
    readonly declarations: readonly FactDeclaration[]
    /** The declarations left out above, with the model's reason, in CSS order. */
    readonly omitted: readonly FactOmission[]
    /** Its cells by target, the element first. */
    readonly cells: readonly TargetCells[]
    /** Every custom property it writes or reads, in UTF-8 order. */
    readonly variables: readonly string[]
}

/** What a class's facts are decided against (architecture §4.3). */
export interface FactScope {
    /** Readers and certified defaults: under the stable-key rule, Level 1 for every variable Level 1 knows. */
    readonly keyFacts: VariableFacts
    /** Helper and reader sets for cells: the whole stylesheet. */
    readonly mergeFacts: VariableFacts
    /** Shared derivations under this catalogue’s fixed merge facts. */
    readonly mergeMemo?: MergeFactMemo
    /** The value properties of the root a class's step 8 uses, or none. */
    valueProperties(evidence: CatalogueClass): readonly string[]
    /** The key of the class without its modifier, when that class is valid and emits CSS. */
    unmodifiedKey(evidence: CatalogueClass): AuthoringKey | null
}

const NONE: readonly never[] = Object.freeze([])

/** The link classification and cell unions of one catalogue’s merge scope. */
export class MergeFactMemo {
    readonly #links = new Map<string, boolean>()
    readonly #unions = new CellUnions()
    readonly #isHelper: (variable: string) => boolean

    constructor(facts: VariableFacts) {
        this.#isHelper = (variable) => facts.isHelper(variable)
    }

    link(value: string): boolean {
        let link = this.#links.get(value)
        if (link === undefined) {
            link = isLinkValue(value, this.#isHelper)
            this.#links.set(value, link)
        }
        return link
    }

    union(footprints: readonly (readonly string[])[]): readonly string[] {
        return this.#unions.union(footprints)
    }
}

type ValuedKeyDeclaration = KeyDeclaration & { readonly value: string }

/** The original declarations and certified-default partition used for a class's key. */
export interface KeyInputs {
    /** All declarations of the class, in its CSS order. */
    readonly declarations: readonly Declaration[]
    /** The certified defaults already excluded from `kept`. */
    readonly certifiedDefaults: ReadonlySet<Declaration>
    readonly target: string
    readonly atTarget: readonly ValuedKeyDeclaration[]
    readonly properties: readonly string[]
    readonly kept: readonly Declaration[]
    readonly important: boolean | null
}

/** §3.1 steps 3–4 of a class, under a scope's key facts. */
export function keyInputs(
    evidence: CatalogueClass,
    keyFacts: VariableFacts
): KeyInputs {
    const declarations = classDeclarations(evidence)
    // A certified default is only removed beside a declaration of another key.
    const excluded =
        declarations.length > 1
            ? certifiedDefaults(declarations, keyFacts)
            : new Set<Declaration>()
    const kept =
        excluded.size === 0
            ? declarations
            : declarations.filter((d) => !excluded.has(d))
    const valued = (declaration: Declaration): ValuedKeyDeclaration => ({
        property: declaration.property.startsWith('--')
            ? declaration.property
            : canonicalProperty(declaration.property),
        readers: declaration.property.startsWith('--')
            ? keyFacts.readers(declaration.property, declaration.target)
            : NONE,
        value: declaration.value,
    })
    const important = effectiveImportance(declarations)
    const first = kept[0]
    if (kept.length === 1 && first !== undefined) {
        const atTarget = [valued(first)]
        return {
            declarations,
            certifiedDefaults: excluded,
            target: first.target,
            atTarget,
            properties: keyProperties(atTarget),
            kept,
            important,
        }
    }
    const at = (target: string): ValuedKeyDeclaration[] => {
        const selected: ValuedKeyDeclaration[] = []
        for (const declaration of kept)
            if (declaration.target === target)
                selected.push(valued(declaration))
        return selected
    }
    // 3. The element when the class sets a property there, otherwise the
    // first other selector of its CSS that does. Keep the inputs we already read.
    let target = ''
    let atTarget = at(target)
    let properties = keyProperties(atTarget)
    if (properties.length === 0) {
        const selectors = new Set<string>()
        let own = false
        for (const declaration of kept) {
            if (declaration.foreign) selectors.add(declaration.target)
            else own = true
        }
        const fallback = own ? '' : (selectors.values().next().value ?? '')
        let fallbackInputs = atTarget
        for (const selector of selectors) {
            if (selector === '') continue
            const selected = at(selector)
            if (selector === fallback) fallbackInputs = selected
            const names = keyProperties(selected)
            if (names.length === 0) continue
            target = selector
            atTarget = selected
            properties = names
            break
        }
        if (properties.length === 0 && fallback !== '') {
            target = fallback
            atTarget = fallbackInputs
        }
    }
    return {
        declarations,
        certifiedDefaults: excluded,
        target,
        atTarget,
        properties,
        kept,
        important,
    }
}

/** The value properties of a root from its classes' key inputs (§3.1 step 8). */
export function valuePropertiesOf(
    classes: readonly KeyInputs[]
): readonly string[] {
    return rootValueProperties(
        classes.map((inputs) => propertyDeclarations(inputs.atTarget))
    )
}

/** Derives one class's facts. */
export function deriveClassFact(
    evidence: CatalogueClass,
    scope: FactScope,
    inputs = keyInputs(evidence, scope.keyFacts)
): ClassFact {
    const key = authoringKey(
        {
            utility: evidence.name,
            declarations: inputs.atTarget,
            valueProperties:
                inputs.properties.length > 1
                    ? scope.valueProperties(evidence)
                    : NONE,
            unmodified:
                (evidence.candidate?.modifier ?? null) === null
                    ? null
                    : scope.unmodifiedKey(evidence),
        },
        inputs.properties
    )
    return {
        candidate: evidence.name,
        key,
        target: inputs.target,
        properties: inputs.properties,
        ...mergeFacts(inputs, scope),
    }
}

type MergeScope = Pick<FactScope, 'keyFacts' | 'mergeFacts' | 'mergeMemo'>

type MergeResult = Pick<
    ClassFact,
    'declarations' | 'omitted' | 'cells' | 'variables' | 'important'
>

function mergedDeclaration(
    declaration: Declaration,
    custom: boolean,
    reads: readonly string[],
    scope: MergeScope
): FactDeclaration {
    const property = custom
        ? declaration.property
        : canonicalProperty(declaration.property)
    const link =
        reads.length > 0 &&
        (scope.mergeMemo?.link(declaration.value) ??
            isLinkValue(declaration.value, (variable) =>
                scope.mergeFacts.isHelper(variable)
            ))
    return {
        property,
        value: declaration.value,
        important: declaration.important,
        target: declaration.target,
        condition: declaration.condition,
        link,
        cells: declarationCells({ property, link }),
        readers: custom
            ? scope.keyFacts.readers(declaration.property, declaration.target)
            : NONE,
    }
}

const SORTED_READS = new WeakMap<readonly string[], readonly string[]>()

/** The reference memo is already distinct; a one-declaration class shares its sorted reads. */
function sortedReads(reads: readonly string[]): readonly string[] {
    if (reads.length < 2) return reads
    let sorted = SORTED_READS.get(reads)
    if (sorted === undefined) {
        sorted = Object.freeze(sortedUniqueUtf8(reads))
        SORTED_READS.set(reads, sorted)
    }
    return sorted
}

function targetCells(
    target: string,
    declarations: readonly FactDeclaration[],
    memo: MergeFactMemo | undefined
): TargetCells {
    const first = declarations[0]
    if (declarations.length === 1 && first !== undefined)
        return { target, cells: normalizedCells(first.cells) }
    const footprints = declarations.map((declaration) => declaration.cells)
    return { target, cells: memo?.union(footprints) ?? unionCells(footprints) }
}

/** Carries the decisions already made above into one list in the class's CSS order. */
function omissionsOf(
    inputs: Pick<KeyInputs, 'declarations' | 'certifiedDefaults'>,
    unreadCustom: ReadonlySet<Declaration>
): readonly FactOmission[] {
    const omitted: FactOmission[] = []
    for (const declaration of inputs.declarations) {
        const reason = inputs.certifiedDefaults.has(declaration)
            ? 'certified-default'
            : unreadCustom.has(declaration)
              ? 'unread-custom-property'
              : null
        if (reason === null) continue
        omitted.push({
            property: declaration.property.startsWith('--')
                ? declaration.property
                : canonicalProperty(declaration.property),
            value: declaration.value,
            important: declaration.important,
            reason,
        })
    }
    return omitted.length === 0 ? NONE : omitted
}

/** The declarations, cells and variables of a class under a scope’s merge facts. */
export function mergeFacts(
    inputs: Pick<
        KeyInputs,
        'declarations' | 'certifiedDefaults' | 'kept' | 'important'
    >,
    scope: MergeScope
): MergeResult {
    const { kept, important } = inputs
    const merge = scope.mergeFacts
    const unreadCustom = new Set<Declaration>()
    const first = kept[0]
    if (first === undefined) {
        rememberRankSafety(NONE, true)
        return {
            declarations: NONE,
            omitted: omissionsOf(inputs, unreadCustom),
            cells: NONE,
            variables: NONE,
            important,
        }
    }
    if (kept.length === 1) {
        const custom = first.property.startsWith('--')
        const reads = referencedVariables(first.value)
        const variables = custom
            ? reads.length === 0
                ? [first.property]
                : sortedUniqueUtf8([first.property, ...reads])
            : sortedReads(reads)
        if (custom && first.foreign && !merge.isRead(first.property)) {
            unreadCustom.add(first)
            rememberRankSafety(NONE, true)
            return {
                declarations: NONE,
                omitted: omissionsOf(inputs, unreadCustom),
                cells: NONE,
                variables,
                important,
            }
        }
        const declaration = mergedDeclaration(first, custom, reads, scope)
        const declarations = [declaration]
        rememberRankSafety(
            declarations,
            declaration.target === '' && declaration.condition === ''
        )
        return {
            declarations,
            omitted: omissionsOf(inputs, unreadCustom),
            cells: [
                {
                    target: declaration.target,
                    cells: normalizedCells(declaration.cells),
                },
            ],
            variables,
            important,
        }
    }

    // A custom property nothing reads is no write, unless the class only
    // declares such properties on its element (`[--card-gap:12px]`).
    let onlyCustom: boolean | undefined
    let variables: Set<string> | undefined
    const declarations: FactDeclaration[] = []
    let rankSafe = true
    for (const declaration of kept) {
        const custom = declaration.property.startsWith('--')
        if (custom) (variables ??= new Set()).add(declaration.property)
        const reads = referencedVariables(declaration.value)
        for (const variable of reads) (variables ??= new Set()).add(variable)
        if (custom && !merge.isRead(declaration.property)) {
            onlyCustom ??= kept.every(
                (d) =>
                    !d.foreign &&
                    d.property.startsWith('--') &&
                    !merge.isRead(d.property)
            )
            if (!onlyCustom) {
                unreadCustom.add(declaration)
                continue
            }
        }
        const merged = mergedDeclaration(declaration, custom, reads, scope)
        rankSafe &&= merged.target === '' && merged.condition === ''
        declarations.push(merged)
    }
    const names = variables === undefined ? NONE : sortedUniqueUtf8(variables)
    const leading = declarations[0]
    if (leading === undefined) {
        rememberRankSafety(declarations, rankSafe)
        return {
            declarations,
            omitted: omissionsOf(inputs, unreadCustom),
            cells: NONE,
            variables: names,
            important,
        }
    }
    if (
        declarations.every(
            (declaration) => declaration.target === leading.target
        )
    ) {
        rememberRankSafety(declarations, rankSafe)
        return {
            declarations,
            omitted: omissionsOf(inputs, unreadCustom),
            cells: [targetCells(leading.target, declarations, scope.mergeMemo)],
            variables: names,
            important,
        }
    }
    const byTarget = new Map<string, FactDeclaration[]>([['', []]])
    for (const declaration of declarations) {
        const list = byTarget.get(declaration.target)
        if (list) list.push(declaration)
        else byTarget.set(declaration.target, [declaration])
    }
    const cells: TargetCells[] = []
    for (const [target, list] of byTarget)
        if (list.length > 0)
            cells.push(targetCells(target, list, scope.mergeMemo))
    rememberRankSafety(declarations, rankSafe)
    return {
        declarations,
        omitted: omissionsOf(inputs, unreadCustom),
        cells,
        variables: names,
        important,
    }
}
