import {
    AdmissionCells,
    type AdmissionSignature,
    compareUtf8,
    sortedUniqueUtf8,
    keyArbitraryProperties,
    TX_KEY_NAMES,
} from '@tailwind-x/model'
import type { Catalogue, ClassForm } from './catalogue.ts'
import type { CatalogueOptions, EntryProperties } from './catalogue_renderer.ts'
import {
    hasRootForms,
    type KeyFormTable,
    rootFormPatterns,
} from './key_forms.ts'
import { leadOf, literalUnion } from './text.ts'
import type { ContractToken, ThemeRenderer } from './tokens.ts'
import type { CatalogueAnswers } from './typegen.ts'
import { type ValueSetPool, ValueSets } from './value_sets.ts'

interface Group {
    readonly key: string
    readonly signature: string
    readonly names: string[]
    readonly values: string[]
}

interface Observation {
    readonly name: string
    readonly key: string
    readonly admission: AdmissionSignature | null
}

const NO_OBSERVATIONS: readonly Observation[] = []
const STYLE_KEYS = TX_KEY_NAMES.filter((key) => key !== 'utilities')
const idOf = (group: Group) => `${group.key}/${group.signature}`

/** Intern the cell unions the checker compares; diagnostic labels are not a type distinction. */
class Requirements {
    readonly #cells: (readonly string[])[] = []
    readonly #indices = new Map<string, string>()
    readonly #identities = new WeakMap<readonly string[], string>()
    readonly #admission = new AdmissionCells()
    readonly #requirements = new WeakMap<
        AdmissionSignature,
        readonly string[] | null
    >()

    cells(signature: AdmissionSignature | null): readonly string[] | null {
        if (signature === null) return null
        const known = this.#requirements.get(signature)
        if (known !== undefined) return known
        const cells = this.#admission.required(signature)
        this.#requirements.set(signature, cells)
        return cells
    }

    coverage(key: string): readonly string[] {
        return this.#admission.coverage(key)
    }

    intern(cells: readonly string[]): string {
        const interned = this.#identities.get(cells)
        if (interned !== undefined) return interned
        const identity = cells.join('\u0000')
        let id = this.#indices.get(identity)
        if (id === undefined) {
            id = `r${this.#cells.length}`
            this.#cells.push(cells)
            this.#indices.set(identity, id)
        }
        this.#identities.set(cells, id)
        return id
    }

    render(): string {
        return this.#cells
            .map(
                (cells, index) =>
                    `  readonly r${index}: ${literalUnion(cells)};`
            )
            .join('\n')
    }
}

/** A root pattern must not cover a known finite candidate with weaker requirements or the wrong authoring key. */
class FormObservations {
    readonly #byRoot = new Map<string, Observation[]>()
    readonly #modified = new Map<string, Observation[]>()
    readonly #proofs = new Map<string, Observation>()
    readonly #numericByRoot = new Map<string, Map<string, Observation[]>>()
    readonly #lead: string

    constructor(
        catalogue: Catalogue,
        forms: KeyFormTable,
        answers: Pick<CatalogueAnswers, 'admission'>
    ) {
        this.#lead = leadOf(catalogue.summary.prefix)
        const observed = new Set<string>()
        const index = (observation: Observation, form: ClassForm | null) => {
            const slash = observation.name.lastIndexOf('/')
            // With no modifier or fraction, only an atom or a numeric value
            // can overlap an open root pattern. Shorter roots cannot turn a
            // nonnumeric value into a number or percentage.
            if (
                slash < 0 &&
                (form === null ||
                    (form.value !== null &&
                        !/^\d+(?:\.\d+)?%?$/u.test(form.value)))
            )
                return
            if (observed.has(observation.name)) return
            observed.add(observation.name)
            if (slash >= 0) {
                this.#proofs.set(observation.name, observation)
                const base = observation.name.slice(0, slash)
                let entries = this.#modified.get(base)
                if (entries === undefined)
                    this.#modified.set(base, (entries = []))
                entries.push(observation)
            }
            for (const root of catalogue.matchingRoots(
                observation.name,
                form
            )) {
                let bucket = this.#byRoot.get(root)
                if (bucket === undefined) this.#byRoot.set(root, (bucket = []))
                bucket.push(observation)
            }
        }
        for (const item of catalogue.classes) index(item, item.form)
        for (const name of forms.probes()) {
            const key = forms.keyOfProbe(name)
            if (key !== null)
                index(
                    { name, key, admission: answers.admission(name) },
                    catalogue.formOf(name)
                )
        }
    }

    of(root: string): readonly Observation[] {
        return this.#byRoot.get(root) ?? NO_OBSERVATIONS
    }

    modifiedOf(base: string): readonly Observation[] {
        return this.#modified.get(base) ?? NO_OBSERVATIONS
    }

    proofOf(name: string): Observation | undefined {
        return this.#proofs.get(name)
    }

    /** Partition numeric bases once for every named modifier domain of a root. */
    numericOf(root: string, modifier: string): readonly Observation[] {
        let byModifier = this.#numericByRoot.get(root)
        if (byModifier === undefined) {
            byModifier = new Map()
            this.#numericByRoot.set(root, byModifier)
            const prefix = this.#lead + root + '-'
            for (const observation of this.of(root)) {
                const { name } = observation
                if (!name.startsWith(prefix)) continue
                const slash = name.indexOf('/', prefix.length)
                if (
                    slash < 0 ||
                    !/^-?\d+(?:\.\d+)?$/u.test(name.slice(prefix.length, slash))
                )
                    continue
                const suffix = name.slice(slash + 1)
                let entries = byModifier.get(suffix)
                if (entries === undefined)
                    byModifier.set(suffix, (entries = []))
                entries.push(observation)
            }
        }
        return byModifier.get(modifier) ?? NO_OBSERVATIONS
    }
}

/**
 * Contract-specific values grouped by requirements of actual candidates.
 * Only the explicitly loose spellings (arbitrary, variant, important, raw)
 * take the key's policy coverage instead of a finite candidate's signature.
 */
export class ContractRenderer {
    readonly #catalogue: Catalogue
    readonly #forms: KeyFormTable
    readonly #theme: ThemeRenderer
    readonly #options: CatalogueOptions
    readonly #pool: ValueSetPool
    readonly #requirements = new Requirements()
    readonly #byKey = new Map<string, Map<string, Group>>()
    readonly #modifierBases = new Map<string, readonly string[]>()
    readonly #modifierRoots = new Set<string>()
    readonly #lead: string

    constructor(
        catalogue: Catalogue,
        forms: KeyFormTable,
        answers: Pick<CatalogueAnswers, 'admission'>,
        tokens: readonly ContractToken[],
        theme: ThemeRenderer,
        options: CatalogueOptions,
        pool: ValueSetPool
    ) {
        this.#catalogue = catalogue
        this.#forms = forms
        this.#theme = theme
        this.#options = options
        this.#pool = pool
        this.#lead = leadOf(catalogue.summary.prefix)
        const groups = new Map<string, Map<AdmissionSignature, Group | null>>()
        for (const item of catalogue.classes) {
            if (item.admission === null) continue
            let signatures = groups.get(item.key)
            if (signatures === undefined)
                groups.set(item.key, (signatures = new Map()))
            let group = signatures.get(item.admission)
            if (group === undefined) {
                const cells = this.#requirements.cells(item.admission)
                group = cells === null ? null : this.#group(item.key, cells)
                signatures.set(item.admission, group)
            }
            group?.names.push(item.name)
        }
        const observations = new FormObservations(catalogue, forms, answers)
        this.#addModifiers(observations)
        this.#addNumericModifiers(observations)
        for (const key of STYLE_KEYS) this.#addForms(key, observations)
        this.#addTokens(tokens)
    }

    #group(key: string, cells: readonly string[]): Group {
        const signature = this.#requirements.intern(cells)
        let groups = this.#byKey.get(key)
        if (!groups) this.#byKey.set(key, (groups = new Map()))
        let group = groups.get(signature)
        if (!group) {
            group = { key, signature, names: [], values: [] }
            groups.set(signature, group)
        }
        return group
    }

    #addForms(key: string, observations: FormObservations): void {
        const forms = this.#forms.formsOf(key)
        const coverage = this.#requirements.coverage(key)
        const loose = this.#group(key, coverage).values
        loose.push('TxRawCandidate<string, Entry>')
        const properties = literalUnion(keyArbitraryProperties(key))
        if (this.#catalogue.classesOf(key).length > 0 || hasRootForms(forms)) {
            loose.push('TxImportantForm', 'TxVariantForm')
            if (this.#options.arbitrary && forms.functional)
                loose.push('TxArbitraryForm')
        } else if (this.#options.arbitrary && properties !== 'never') {
            loose.push('TxImportantForm', 'TxVariantForm')
        }
        if (this.#options.arbitrary && properties !== 'never')
            loose.push(`TxPropertyForm<${properties}>`)
        for (const pattern of rootFormPatterns(forms, this.#lead)) {
            if (
                (pattern.kind === 'modifierRoots' ||
                    pattern.kind === 'bareModifierAtoms') &&
                this.#modifierRoots.has(
                    JSON.stringify([
                        key,
                        pattern.root,
                        pattern.kind === 'bareModifierAtoms',
                    ])
                )
            )
                continue
            this.#observedGroup(
                key,
                observations.of(pattern.root),
                pattern.matches
            )?.values.push(pattern.type)
        }
    }

    /** Overlapping observations must all be admitted by the pattern's policy. */
    #observedGroup(
        key: string,
        observations: readonly Observation[],
        matches?: (name: string) => boolean
    ): Group | undefined {
        const cells = new Set<string>()
        const observed = new Set<readonly string[]>()
        for (const observation of observations) {
            if (matches !== undefined && !matches(observation.name)) continue
            const requirements = this.#requirements.cells(observation.admission)
            if (observation.key !== key || requirements === null) return
            if (!observed.has(requirements)) {
                observed.add(requirements)
                for (const cell of requirements) cells.add(cell)
            }
        }
        if (observed.size > 0) return this.#group(key, sortedUniqueUtf8(cells))
    }

    #addNumericModifiers(observations: FormObservations): void {
        const groups = new Map<Group, Map<string, string[]>>()
        for (const form of this.#forms.numericModifiers) {
            const proof = observations.proofOf(form.probe)
            if (
                proof === undefined ||
                this.#requirements.cells(proof.admission) === null
            )
                continue
            const key = proof.key
            this.#modifierRoots.add(JSON.stringify([key, form.root, false]))
            const group = this.#observedGroup(
                key,
                observations.numericOf(form.root, form.modifier)
            )
            if (!group) continue
            let roots = groups.get(group)
            if (roots === undefined) groups.set(group, (roots = new Map()))
            let modifiers = roots.get(form.root)
            if (modifiers === undefined) roots.set(form.root, (modifiers = []))
            modifiers.push(form.modifier)
        }
        for (const [group, roots] of groups)
            for (const [root, modifiers] of roots)
                group.values.push(
                    `(\`\${${JSON.stringify(this.#lead + root)}}-\${number}/\${${literalUnion(modifiers)}}\` & TxForm)`
                )
    }

    #addModifiers(observations: FormObservations): void {
        const aliases = new Map<string, string>()
        const byNames = new WeakMap<readonly string[], string>()
        const domains = new Map<Group, Map<string, Set<string>>>()
        const addDomain = (
            group: Group,
            names: readonly string[],
            type: string
        ) => {
            let alias = byNames.get(names)
            if (alias === undefined) {
                const sorted = sortedUniqueUtf8(names)
                const identity = sorted.join('\u0000')
                alias = aliases.get(identity)
                if (alias === undefined) {
                    alias = `TxModifierBase${this.#modifierBases.size}`
                    this.#modifierBases.set(alias, sorted)
                    aliases.set(identity, alias)
                }
                byNames.set(names, alias)
            }
            let bases = domains.get(group)
            if (bases === undefined) domains.set(group, (bases = new Map()))
            let suffixes = bases.get(alias)
            if (suffixes === undefined) bases.set(alias, (suffixes = new Set()))
            suffixes.add(type)
        }
        for (const family of this.#forms.modifierFamilies) {
            this.#modifierRoots.add(
                JSON.stringify([family.key, family.root, family.valueless])
            )
            const familyProof = this.#requirements.cells(
                observations.proofOf(family.probe)?.admission ?? null
            )
            const forms =
                family.namedForms.length > 0
                    ? family.namedForms
                    : [
                          {
                              probe: family.probe,
                              type: 'string',
                              matches: () => true,
                          },
                      ]
            let bases: string[] | undefined
            const modified: {
                base: string
                entries: readonly Observation[]
            }[] = []
            for (const form of forms) {
                const witness = observations.proofOf(form.probe)
                if (witness?.key !== family.key) continue
                const observedProof = this.#requirements.cells(
                    witness.admission
                )
                if (observedProof === null) continue
                // A broad suffix witness may omit declarations when its value
                // has no theme entry. Do not weaken the family's requirements
                // for a whole numeric or open-name domain on that evidence.
                const proof =
                    familyProof !== null &&
                    familyProof !== observedProof &&
                    !form.type.startsWith('"')
                        ? sortedUniqueUtf8([...familyProof, ...observedProof])
                        : observedProof
                // Inventory the family once, not once per modifier domain.
                // Only actual modified observations can depart from its proof.
                if (bases === undefined) {
                    bases = []
                    for (const { name: base } of family.members) {
                        bases.push(base)
                        const entries = observations.modifiedOf(base)
                        if (entries.length > 0) modified.push({ base, entries })
                    }
                }
                const proofCells = new Set(proof)
                const exceptions = new Map<string, readonly string[] | null>()
                for (const { base, entries } of modified) {
                    let cells: Set<string> | undefined
                    let sound = true
                    for (const observation of entries) {
                        if (
                            !form.matches(
                                observation.name.slice(base.length + 1)
                            )
                        )
                            continue
                        const requirement = this.#requirements.cells(
                            observation.admission
                        )
                        if (
                            requirement === null ||
                            observation.key !== family.key
                        ) {
                            sound = false
                            break
                        }
                        if (requirement.some((cell) => !proofCells.has(cell))) {
                            cells ??= new Set(proof)
                            for (const cell of requirement) cells.add(cell)
                        }
                    }
                    if (!sound) exceptions.set(base, null)
                    else if (cells !== undefined)
                        exceptions.set(base, sortedUniqueUtf8(cells))
                }
                if (exceptions.size === 0) {
                    addDomain(this.#group(family.key, proof), bases, form.type)
                    continue
                }
                // Preserve first-use group and alias order for exceptional bases.
                const grouped = new Map<Group, string[]>()
                let proofGroup: Group | undefined
                for (const base of bases) {
                    const cells = exceptions.get(base)
                    if (cells === null) continue
                    const group =
                        cells === undefined
                            ? (proofGroup ??= this.#group(family.key, proof))
                            : this.#group(family.key, cells)
                    let names = grouped.get(group)
                    if (names === undefined) grouped.set(group, (names = []))
                    names.push(base)
                }
                for (const [group, names] of grouped)
                    addDomain(group, names, form.type)
            }
        }
        for (const [group, bases] of domains)
            for (const [alias, suffixes] of bases)
                group.values.push(
                    `(\`\${${alias}}/\${${suffixes.has('string') ? 'string' : [...suffixes].join(' | ')}}\` & TxForm)`
                )
    }

    #addTokens(tokens: readonly ContractToken[]): void {
        const sets = new Map<
            Group,
            Map<
                string,
                { group: string; direction: string | null; paths: string[] }
            >
        >()
        for (const token of tokens) {
            const cells = this.#requirements.cells(token.admission)
            if (cells === null) continue
            const group = this.#group(token.key, cells)
            let byToken = sets.get(group)
            if (!byToken) sets.set(group, (byToken = new Map()))
            const identity = JSON.stringify([token.group, token.direction])
            let set = byToken.get(identity)
            if (!set) {
                set = {
                    group: token.group,
                    direction: token.direction,
                    paths: [],
                }
                byToken.set(identity, set)
            }
            set.paths.push(token.path)
        }
        for (const [group, byToken] of sets)
            for (const set of byToken.values()) {
                const refs = this.#theme
                    .tokenRefs([
                        {
                            group: set.group,
                            paths: [...new Set(set.paths)].sort(compareUtf8),
                        },
                    ])
                    .map((name) => `Theme.${name}<Entry>`)
                group.values.push(
                    ...refs.map((ref) =>
                        set.direction === null
                            ? ref
                            : `TxMemberRef<${JSON.stringify(set.direction)}, ${ref}>`
                    )
                )
            }
    }

    render(
        imports: EntryProperties['imports'],
        keyType: (key: string) => string
    ): string {
        const allGroups = [...this.#byKey.values()].flatMap((groups) => [
            ...groups.values(),
        ])
        const partial = new Map(
            allGroups
                .filter(
                    (group) =>
                        group.names.length > 0 &&
                        group.names.length !==
                            this.#catalogue.classesOf(group.key).length
                )
                .map((group) => [idOf(group), sortedUniqueUtf8(group.names)])
        )
        const factored = new Map([...partial, ...this.#modifierBases])
        const sets = new ValueSets(
            {
                classesOf: (id) => factored.get(id) ?? [],
                literalFormOf: (name) => this.#catalogue.literalFormOf(name),
            },
            [...factored.keys()],
            this.#pool
        )
        const coverage = STYLE_KEYS.map(
            (key) =>
                `  readonly ${JSON.stringify(key)}: ${literalUnion(this.#requirements.coverage(key))};`
        )
        const properties = [...this.#byKey].map(([key, groups]) => {
            const entries = [...groups.values()].map((group) => {
                const parts = [...new Set(group.values)]
                if (group.names.length > 0)
                    parts.unshift(
                        partial.has(idOf(group))
                            ? sets.render(idOf(group))
                            : keyType(key)
                    )
                return `    readonly ${group.signature}: ${parts.join(' | ')};`
            })
            return `  readonly ${JSON.stringify(key)}: {\n${entries.join('\n')}\n  };`
        })
        return [
            'import type { TxMemberRef, TxRawCandidate } from "@tailwind-x/core";',
            'import type { ProjectEntry } from "@tailwind-x/core/internal";',
            'import type { TxForm, TxImportantForm, TxVariantForm, TxArbitraryForm, TxPropertyForm } from "./forms.js";',
            ...imports
                .filter(({ name }) => name !== 'Theme')
                .map(
                    ({ name, file }) =>
                        `import type * as ${name} from "./${file.replace(/\.d\.ts$/u, '.js')}";`
                ),
            'import type * as Theme from "./theme.js";',
            ...sets.sets.map(
                (set, index) => `type TxValueSet${index} = ${set.literal};`
            ),
            ...[...this.#modifierBases.keys()].map(
                (alias) => `type ${alias} = ${sets.render(alias)};`
            ),
            'export interface GeneratedContractCoverage {',
            ...coverage,
            '}',
            'export interface GeneratedContractRequirements {',
            this.#requirements.render(),
            '}',
            'export interface GeneratedContractProperties<Entry extends string | ProjectEntry> {',
            ...properties,
            '}',
            '',
        ].join('\n')
    }
}
