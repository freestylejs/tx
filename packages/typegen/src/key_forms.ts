/**
 * The spellings of a class beyond its catalogue literal, typed per key through template literals
 * (architecture §4.6): bare numbers, percentages, fractions and modifiers by utility root. Typegen
 * does not run Tailwind: `plan` lists the probe candidates it needs, the session asks the host's facts for them, and
 * `KeyFormTable` reads the answers (the key each probe lands in, or none).
 */
import { compareUtf8 } from '@tailwind-x/model'
import type { Catalogue, CatalogueClass } from './catalogue.ts'
import { leadOf } from './text.ts'

/** The key a probe candidate lands in, or `null` when Tailwind does not take it. */
export type ProbeAnswers = (candidate: string) => string | null

export interface KeyForms {
    /** The key has functional utilities, so arbitrary values may land in it. */
    readonly functional: boolean
    readonly bareRoots: readonly string[]
    readonly fractionRoots: readonly string[]
    readonly percentRoots: readonly string[]
    readonly modifierRoots: readonly string[]
    /** Utilities that take a modifier with no value (`shadow/50`). */
    readonly bareModifierAtoms: readonly string[]
}

const NO_FORMS: KeyForms = {
    functional: false,
    bareRoots: [],
    fractionRoots: [],
    percentRoots: [],
    modifierRoots: [],
    bareModifierAtoms: [],
}

const NUMBER = /^-?\d+(?:\.\d+)?$/u

/** A modifier no theme names: a root that takes it takes any name. */
const ANY_NAME = 'txname'
const FRACTION = /^\d+\/\d+$/u

/** A form's roots, indexed both by key and across all keys. */
class RootTable {
    readonly #byKey = new Map<string, Set<string>>()
    readonly #roots = new Set<string>()

    add(key: string, root: string): void {
        let roots = this.#byKey.get(key)
        if (roots === undefined) this.#byKey.set(key, (roots = new Set()))
        roots.add(root)
        this.#roots.add(root)
    }

    hasRoot(root: string): boolean {
        return this.#roots.has(root)
    }

    get(key: string): ReadonlySet<string> | undefined {
        return this.#byKey.get(key)
    }

    [Symbol.iterator]() {
        return this.#byKey.entries()
    }
}

/** One probe and what its answer adds. */
interface Probe {
    readonly candidate: string
    /** Records the probe's answer; `key` is where it landed. */
    readonly apply?: (key: string) => void
}

/** The form tables of every key of a catalogue, `utilities` included. */
export class KeyFormTable {
    readonly #functional = new RootTable()
    readonly #bare = new RootTable()
    readonly #fraction = new RootTable()
    readonly #percent = new RootTable()
    readonly #modifier = new RootTable()
    readonly #valueless = new RootTable()
    readonly #lead: string
    readonly #probes: readonly Probe[]
    readonly #candidates: readonly string[]
    readonly #keys = new Map<string, string | null>()
    readonly #forms = new Map<string, KeyForms>()
    readonly modifierFamilies: readonly ModifierFamily[]
    readonly numericModifiers: readonly NumericModifier[]

    constructor(catalogue: Catalogue) {
        this.#lead = leadOf(catalogue.summary.prefix)
        const listed = new Map<string, string>()
        for (const item of catalogue.classes) {
            const form = item.form
            if (!form) continue
            const modifier = item.modifiers[0]
            if (modifier !== undefined && !listed.has(form.root))
                listed.set(form.root, modifier)
            if (form.value === null) continue
            this.#functional.add(item.key, form.root)
            if (NUMBER.test(form.value)) this.#bare.add(item.key, form.root)
            else if (FRACTION.test(form.value))
                this.#fraction.add(item.key, form.root)
            else if (/^\d+(?:\.\d+)?%$/u.test(form.value))
                this.#percent.add(item.key, form.root)
        }
        const suggested = new Map(catalogue.summary.rootModifiers)
        this.modifierFamilies = modifierFamilies(catalogue, listed, suggested)
        this.numericModifiers = numericModifiers(
            catalogue,
            this.modifierFamilies,
            this.#lead
        )
        this.#probes = this.#plan(catalogue, listed, suggested)
        const candidates = new Set(this.#probes.map((probe) => probe.candidate))
        for (const candidate of candidates) {
            const item = catalogue.classOf(candidate)
            if (item === undefined) continue
            this.#keys.set(candidate, item.key)
            candidates.delete(candidate)
        }
        this.#candidates = [...candidates]
    }

    /** The candidates whose keys the table needs, in a stable order. */
    probes(): readonly string[] {
        return this.#candidates
    }

    /** Applies the answers of `probes()`. */
    answer(answers: ProbeAnswers): this {
        this.#forms.clear()
        for (const candidate of this.#candidates)
            this.#keys.set(candidate, answers(candidate))
        for (const probe of this.#probes) {
            if (probe.apply === undefined) continue
            const key = this.keyOfProbe(probe.candidate)
            if (key !== null) probe.apply(key)
        }
        return this
    }

    /** The exact observed key shared by form application and contract proofs. */
    keyOfProbe(candidate: string): string | null {
        return this.#keys.get(candidate) ?? null
    }

    formsOf(key: string): KeyForms {
        const known = this.#forms.get(key)
        if (known !== undefined) return known
        const sorted = (table: RootTable) =>
            [...(table.get(key) ?? [])].sort(compareUtf8)
        const forms: KeyForms = {
            functional: this.#functional.get(key) !== undefined,
            bareRoots: sorted(this.#bare),
            fractionRoots: sorted(this.#fraction),
            percentRoots: sorted(this.#percent),
            modifierRoots: sorted(this.#modifier),
            bareModifierAtoms: sorted(this.#valueless),
        }
        const result = hasRootForms(forms) ? forms : NO_FORMS
        this.#forms.set(key, result)
        return result
    }

    #plan(
        catalogue: Catalogue,
        listed: ReadonlyMap<string, string>,
        suggested: ReadonlyMap<string, string>
    ): Probe[] {
        const probes: Probe[] = []
        // A fraction lands where its root's numeric values do, and so may a negative value the catalogue does not
        // list (`-hue-rotate-15`): one probe of each per root.
        for (const [key, roots] of this.#bare) {
            for (const root of roots) {
                probes.push({
                    candidate: `${this.#lead}${root}-1/2`,
                    apply: (found) => {
                        if (found === key) this.#fraction.add(key, root)
                    },
                })
                if (!root.startsWith('-') && !roots.has(`-${root}`))
                    probes.push({
                        candidate: `${this.#lead}-${root}-1`,
                        apply: (found) => {
                            if (found === key) this.#bare.add(key, `-${root}`)
                        },
                    })
            }
        }
        // Probe the modified class, not the base's signature. Distinct base requirements and
        // modifier lists are separate families; overloaded roots keep their authoring keys.
        const valued = new Set<string>()
        for (const family of this.modifierFamilies) {
            if (!family.valueless) valued.add(family.root)
            probes.push({
                candidate: family.probe,
                apply: (found) =>
                    (family.valueless ? this.#valueless : this.#modifier).add(
                        found,
                        family.root
                    ),
            })
        }
        // Keep the named modifier domain independent of the finite base domain.
        // Probe each listed name on an unlisted numeric base; each answer carries
        // the modified candidate's own key and admission signature.
        for (const family of this.modifierFamilies)
            for (const form of family.namedForms)
                probes.push({ candidate: form.probe })
        for (const form of this.numericModifiers)
            probes.push({
                candidate: form.probe,
                apply: (found) => this.#modifier.add(found, form.root),
            })
        // Roots whose numeric values the catalogue does not spell (`col-4`, `start-4`, `from-13%`): a bare number, a
        // percentage and a fraction that compile on a root are classified unless the catalogue gave the root the form.
        for (const root of [...catalogue.roots].sort(compareUtf8)) {
            for (const [value, table] of [
                ['13', this.#bare],
                ['50%', this.#percent],
                ['1/2', this.#fraction],
            ] as const) {
                if (table.hasRoot(root)) continue
                probes.push({
                    candidate: `${this.#lead}${root}-${value}`,
                    apply: (found) => table.add(found, root),
                })
            }
            // A numeric-only root has no valued catalogue class to probe with a modifier.
            // Ask once, but grant the modifier form only when a numeric form also compiled.
            if (!valued.has(root)) {
                const modifier =
                    listed.get(root) ?? suggested.get(root) ?? ANY_NAME
                probes.push({
                    candidate: `${this.#lead}${root}-13/${modifier}`,
                    apply: (found) => {
                        if (
                            [this.#bare, this.#percent, this.#fraction].some(
                                (table) => table.hasRoot(root)
                            )
                        )
                            this.#modifier.add(found, root)
                    },
                })
            }
        }
        return probes
    }
}

/** A finite base family whose modified form is probed separately. */
export interface ModifierFamily {
    readonly key: string
    readonly root: string
    readonly valueless: boolean
    readonly members: readonly CatalogueClass[]
    readonly probe: string
    readonly namedModifiers: readonly string[]
    readonly namedForms: readonly ModifierForm[]
}

/** A modifier domain with a representative class to ask the provider about. */
export interface ModifierForm {
    readonly probe: string
    readonly type: string
    matches(modifier: string): boolean
}

export interface NumericModifier extends ModifierForm {
    readonly root: string
    readonly modifier: string
}

const named = (modifier: string) =>
    !NUMBER.test(modifier) && !/^\d+(?:\.\d+)?%$/u.test(modifier)

function namedForm(base: string, modifier: string): ModifierForm {
    return {
        probe: `${base}/${modifier}`,
        type: JSON.stringify(modifier),
        matches: (value) => value === modifier,
    }
}

/** Families with named completions also have separately proven numeric forms. */
function namedForms(
    base: string,
    modifiers: readonly string[]
): ModifierForm[] {
    return [
        ...modifiers.map((modifier) => namedForm(base, modifier)),
        {
            probe: `${base}/13`,
            type: 'number',
            matches: (value) => NUMBER.test(value),
        },
        {
            probe: `${base}/13%`,
            type: '`${number}%`',
            matches: (value) => /^-?\d+(?:\.\d+)?%$/u.test(value),
        },
        {
            // Retain a finite base's existing open-name form only when the
            // provider actually takes a name outside the completion list.
            probe: `${base}/${ANY_NAME}`,
            type: 'string',
            matches: () => true,
        },
    ]
}

function numericModifiers(
    catalogue: Catalogue,
    families: readonly ModifierFamily[],
    lead: string
): NumericModifier[] {
    const names = new Map<string, Set<string>>()
    for (const family of families) {
        if (family.valueless) continue
        const modifiers = family.namedModifiers
        if (modifiers.length === 0) continue
        let rootNames = names.get(family.root)
        if (rootNames === undefined)
            names.set(family.root, (rootNames = new Set()))
        for (const modifier of modifiers) rootNames.add(modifier)
    }
    const forms: NumericModifier[] = []
    for (const [root, modifiers] of names) {
        let value = 13
        while (catalogue.hasClass(`${lead}${root}-${value}`)) value++
        const base = `${lead}${root}-${value}`
        for (const modifier of modifiers)
            forms.push({ ...namedForm(base, modifier), root, modifier })
    }
    return forms
}

type MutableFamily = Omit<ModifierFamily, 'members'> & {
    members: CatalogueClass[]
}
type FamiliesByRoot = Map<
    string,
    Map<
        string,
        Map<CatalogueClass['admission'], Map<readonly string[], MutableFamily>>
    >
>

function modifierFamilies(
    catalogue: Catalogue,
    listed: ReadonlyMap<string, string>,
    suggested: ReadonlyMap<string, string>
): readonly ModifierFamily[] {
    const valued: FamiliesByRoot = new Map()
    const bare: FamiliesByRoot = new Map()
    const families: MutableFamily[] = []
    const namedLists = new Map<readonly string[], readonly string[]>()
    for (const item of catalogue.classes) {
        if (!item.form || item.name.includes('/')) continue
        const { root, value } = item.form
        const valueless = value === null
        const roots = valueless ? bare : valued
        let keys = roots.get(root)
        if (keys === undefined) roots.set(root, (keys = new Map()))
        let signatures = keys.get(item.key)
        if (signatures === undefined)
            keys.set(item.key, (signatures = new Map()))
        let modifiers = signatures.get(item.admission)
        if (modifiers === undefined)
            signatures.set(item.admission, (modifiers = new Map()))
        let family = modifiers.get(item.modifiers)
        if (family === undefined) {
            let names = namedLists.get(item.modifiers)
            if (names === undefined) {
                names = item.modifiers.filter(named)
                namedLists.set(item.modifiers, names)
            }
            const modifier =
                item.modifiers[0] ??
                listed.get(root) ??
                suggested.get(root) ??
                ANY_NAME
            family = {
                key: item.key,
                root,
                valueless,
                members: [],
                probe: `${item.name}/${modifier}`,
                namedModifiers: names,
                namedForms:
                    names.length > 0 ? namedForms(item.name, names) : [],
            }
            modifiers.set(item.modifiers, family)
            families.push(family)
        }
        family.members.push(item)
    }
    return families
}

export function hasRootForms(forms: KeyForms): boolean {
    return (
        forms.functional ||
        forms.bareRoots.length > 0 ||
        forms.fractionRoots.length > 0 ||
        forms.percentRoots.length > 0 ||
        forms.modifierRoots.length > 0 ||
        forms.bareModifierAtoms.length > 0
    )
}

const rootUnion = (lead: string, list: readonly string[]) =>
    list.map((root) => JSON.stringify(`${lead}${root}`)).join(' | ')

const ROOT_FORMS = [
    {
        roots: 'modifierRoots',
        suffix: '-${string}/${string}',
        matches: /^-.+\/.+$/u,
    },
    { roots: 'bareModifierAtoms', suffix: '/${string}', matches: /^\/.+$/u },
    { roots: 'bareRoots', suffix: '-${number}', matches: /^-\d+(?:\.\d+)?$/u },
    {
        roots: 'percentRoots',
        suffix: '-${number}%',
        matches: /^-\d+(?:\.\d+)?%$/u,
    },
    {
        roots: 'fractionRoots',
        suffix: '-${number}/${number}',
        matches: /^-\d+\/\d+$/u,
    },
] as const

function renderRootForm(
    lead: string,
    roots: readonly string[],
    suffix: string
): string {
    return `(\`\${${rootUnion(lead, roots)}}${suffix}\` & TxForm)`
}

/** A root pattern and the finite candidates it can also match. */
export interface RootFormPattern {
    readonly root: string
    readonly type: string
    readonly kind: (typeof ROOT_FORMS)[number]['roots']
    matches(candidate: string): boolean
}

/** Both ordinary styles and contracts spell root patterns through the same form table. */
export function rootFormPatterns(
    forms: KeyForms,
    lead: string
): readonly RootFormPattern[] {
    return ROOT_FORMS.flatMap((form) =>
        forms[form.roots].map((root) => ({
            root,
            kind: form.roots,
            type: renderRootForm(lead, [root], form.suffix),
            matches: (candidate) =>
                candidate.startsWith(lead + root) &&
                form.matches.test(candidate.slice(lead.length + root.length)),
        }))
    )
}

/**
 * A key's patterns: the loose important and variant-prefix forms; the loose arbitrary-value forms when the key has
 * functional utilities; its own arbitrary properties (`[padding-top:3px]` under `padding`); and modifier, bare,
 * percentage and fraction values by utility root, written after `lead` (`leadOf`). Each pattern is intersected with the `TxForm` brand so TypeScript
 * keeps the catalogue literals it matches, which editor completion lists.
 */
export function renderForms(
    forms: KeyForms,
    arbitrary: boolean,
    properties: string,
    lead: string
): string {
    const parts = ['TxImportantForm', 'TxVariantForm']
    if (arbitrary) {
        if (forms.functional) parts.push('TxArbitraryForm')
        if (properties !== 'never') parts.push(`TxPropertyForm<${properties}>`)
    }
    for (const form of ROOT_FORMS)
        if (forms[form.roots].length > 0)
            parts.push(renderRootForm(lead, forms[form.roots], form.suffix))
    return parts.join(' | ')
}
