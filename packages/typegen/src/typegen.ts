/**
 * Typegen (architecture §5): the `.tx/` declarations, as files the session commits through its transaction. It is pure: no
 * file system, no Tailwind. Two layers:
 *
 * - the catalogue layer, per knowledge digest, theme and options: `types/catalogue/<id>/` (keys, forms, style
 *   properties, known variants, theme namespaces and tokens), shared by every entry of one state and projection;
 * - the entry layer: `types/<entry>/schema.d.ts` (the schema the facade reads, with the entry's style keys written for
 *   it, no type parameter), `types/entries.d.ts` (each `@tailwind-x/core/entries/<id>` module) and `env.d.ts` (the project's
 *   entry point, which the tsconfig includes).
 *
 * Where a form depends on Tailwind (does `w-1/2` land in `width`? does `w-(--tx-probe)` take a variable of `width`?),
 * `plan` lists the probe candidates and the session answers them through the host's facts.
 */
import path from 'node:path/posix'
import {
    admissionSignature,
    type AdmissionSignature,
    authoringKeyName,
    type CatalogueSummary,
    type FactAnswer,
    hashObject,
    ownValue,
    type PortableTokenGroup,
    probeQualifies,
} from '@tailwind-x/model'
import { Catalogue } from './catalogue.ts'
import {
    type CatalogueOptions,
    CatalogueRenderer,
    type EntryProperties,
} from './catalogue_renderer.ts'
import { DynamicKeyTable, type VariableAnswers } from './dynamic_keys.ts'
import { KeyFormTable, type ProbeAnswers } from './key_forms.ts'
import { docBlock, GENERATED_BANNER } from './text.ts'
import {
    ThemeRenderer,
    type ThemeTypesInput,
    type TokenAnswers,
    TokenKeyTable,
} from './tokens.ts'

/** The rendering format; a change of the declarations' shape changes it, and with it every catalogue id. */
export const TYPEGEN_FORMAT = 1

export interface TypegenOptions {
    /** The generated root, relative to the project root (`typegen.output`). Default `.tx`. */
    readonly output?: string
    readonly splitByDomain?: boolean
    /** Default `true`. */
    readonly documentation?: boolean
    /** `false` under `strict.disableArbitraryLiteral`. Default `true`. */
    readonly arbitrary?: boolean
    /** `false` under `dynamicValues.mode: "forbid"`: no key takes a `tx.css.variable()`. Default `true`. */
    readonly variables?: boolean
}

/** A generated file: its path relative to the project root, with `/` separators. */
export interface TypegenFile {
    readonly path: string
    readonly content: string
}

/** The catalogue layer of one state. */
export interface CatalogueTypes {
    /** The directory name under `types/catalogue/`: a digest of the knowledge digest, the format and the options. */
    readonly id: string
    /** The knowledge digest it was rendered from. */
    readonly digest: string
    readonly files: readonly TypegenFile[]
    /** The style keys each entry of this layer declares in its schema. */
    readonly properties: EntryProperties
}

/** A linked package's Token Contracts by the names `tx.packageTokens()` accepts, each with its tree. */
export interface PackageTokenTypes {
    readonly packageName: string
    readonly names: readonly {
        readonly name: string
        readonly groups: PortableTokenGroup
    }[]
}

export interface EntryTypesInput {
    readonly defaultEntry: string
    /** The package that owns the project's Style Contracts (`name@version`); default none. */
    readonly origin?: string
    /**
     * Every entry of the project, with the catalogue layer its schema is rendered from; `null` for an entry this render
     * does not cover (an `--entry` selection), whose schema stays as it was prepared.
     */
    readonly entries: readonly {
        readonly id: string
        readonly catalogue: Pick<CatalogueTypes, 'id' | 'properties'> | null
        /** The linked packages' Token Contracts `tx.packageTokens()` accepts (the compiler's `PackageThemes.names()`); default none. */
        readonly packageTokens?: readonly PackageTokenTypes[]
    }[]
}

/** The answers of `plan(summary)`'s probes. */
export interface CatalogueAnswers {
    /** The authoring key name of each class Tailwind takes, or `null`. */
    readonly key: ProbeAnswers
    /** Actual admission requirements of form probes, including modified candidates. */
    readonly admission: (candidate: string) => AdmissionSignature | null
    /**
     * For a variable probe `<root>-(--tx-probe)`, its fact when it qualifies its root for a variable of its own key
     * (`probeQualifies`), or `null`. A fact qualifies for its own key or none; `widestRoot` reads the facts.
     */
    readonly variable: VariableAnswers
    /** For a token class `<root>-<name>` (`TokenKeyTable`), its fact, or `null` when Tailwind has no such class. */
    readonly token: TokenAnswers
}

/** The answers of a host `facts` request as catalogue answers. */
export function probeAnswers(
    answers: Readonly<Record<string, FactAnswer>>
): CatalogueAnswers {
    const factOf = (candidate: string) => {
        const answer = ownValue(answers, candidate)
        return answer?.ok === true ? answer.used.fact : null
    }
    return {
        key: (candidate) => {
            const fact = factOf(candidate)
            return fact === null ? null : authoringKeyName(fact.key)
        },
        admission: (candidate) => {
            const fact = factOf(candidate)
            return fact === null ? null : admissionSignature(fact)
        },
        variable: (candidate) => {
            const fact = factOf(candidate)
            return fact !== null &&
                probeQualifies(fact, authoringKeyName(fact.key))
                ? fact
                : null
        },
        token: factOf,
    }
}

interface CataloguePlan {
    readonly catalogue: Catalogue
    readonly forms: KeyFormTable
    readonly dynamic: DynamicKeyTable | null
    readonly tokenInput: ThemeTypesInput['projection']['tokens']
    readonly tokens: TokenKeyTable
}

export class Typegen {
    readonly #output: string
    readonly #options: CatalogueOptions
    readonly #plans = new WeakMap<CatalogueSummary, CataloguePlan>()

    constructor(options: TypegenOptions = {}) {
        this.#output = path
            .normalize(options.output ?? '.tx')
            .replace(/\/$/u, '')
        this.#options = {
            splitByDomain: options.splitByDomain ?? false,
            documentation: options.documentation ?? true,
            arbitrary: options.arbitrary ?? true,
            // Only the forbidding mode is part of the options, so a default layer keeps its id.
            ...(options.variables === false ? { variables: false } : {}),
        }
    }

    /** The generated root, relative to the project root, with `/` separators. */
    get output(): string {
        return this.#output
    }

    /**
     * The candidates the catalogue layer of `summary` and `theme` needs: the form probes, one variable probe per root,
     * then each token's class on each root that takes its namespace.
     */
    plan(summary: CatalogueSummary, theme: ThemeTypesInput): readonly string[] {
        const plan = this.#prepare(summary, theme)
        this.#plans.set(summary, plan)
        return [
            ...new Set([
                ...plan.forms.probes(),
                ...(plan.dynamic?.probes() ?? []),
                ...plan.tokens.probes(),
            ]),
        ]
    }

    /** The probe plan and its un-answered tables belong to the same input as the render. */
    #prepare(summary: CatalogueSummary, theme: ThemeTypesInput): CataloguePlan {
        const planned = this.#plans.get(summary)
        if (planned?.tokenInput === theme.projection.tokens) return planned
        const catalogue = planned?.catalogue ?? new Catalogue(summary)
        return {
            catalogue,
            forms: planned?.forms ?? new KeyFormTable(catalogue),
            dynamic:
                this.#options.variables === false
                    ? null
                    : (planned?.dynamic ??
                      new DynamicKeyTable(summary, catalogue.keyRoots)),
            tokenInput: theme.projection.tokens,
            tokens: new TokenKeyTable(
                summary,
                theme.projection.tokens,
                theme.projection.tokens.length === 0
                    ? undefined
                    : catalogue.keyRoots
            ),
        }
    }

    /**
     * The catalogue layer's id: a digest of the knowledge digest, the theme input, the format and the options. Two
     * entries share a layer when all four are equal; a cache of layers is keyed by it.
     */
    catalogueId(summary: CatalogueSummary, theme: ThemeTypesInput): string {
        return hashObject({
            digest: summary.digest,
            theme: {
                tokens: theme.projection.tokens,
                surface: theme.surface,
            },
            format: TYPEGEN_FORMAT,
            options: this.#options,
        })
            .replace(/^sha256:/u, '')
            .slice(0, 16)
    }

    /**
     * The catalogue layer of `summary` and `theme`, given the answers of `plan(summary, theme)`. `answered`, the digest of
     * answers that are a function of more than the summary (a plugin read a file or variable for a class), goes into
     * the id: two entries whose states have one summary then have a layer each.
     */
    catalogue(
        summary: CatalogueSummary,
        answers: CatalogueAnswers,
        theme: ThemeTypesInput,
        answered?: string
    ): CatalogueTypes {
        const plan = this.#prepare(summary, theme)
        // Answering mutates the form table. Consume the plan, never retain answered forms.
        this.#plans.delete(summary)
        const catalogue = plan.catalogue
        const forms = plan.forms.answer(answers.key)
        const dynamic = plan.dynamic?.answer(answers.variable) ?? []
        const tokens = plan.tokens.resolve(answers.token)
        const shared = this.catalogueId(summary, theme)
        const id =
            answered === undefined
                ? shared
                : hashObject({ catalogue: shared, answered })
                      .replace(/^sha256:/u, '')
                      .slice(0, 16)
        const directory = path.join(this.#output, 'types', 'catalogue', id)
        const rendered = new CatalogueRenderer(
            catalogue,
            forms,
            dynamic,
            tokens.ordinary,
            tokens.contracts,
            answers,
            new ThemeRenderer(theme.surface, this.#options.documentation),
            this.#options
        ).render()
        return {
            id,
            digest: summary.digest,
            files: rendered.files.map((file) =>
                generated(path.join(directory, file.path), file.content)
            ),
            properties: rendered.properties,
        }
    }

    /** The entry layer: each entry's schema, the entries' facade modules and `env.d.ts`. */
    entries(input: EntryTypesInput): readonly TypegenFile[] {
        const entries = [...input.entries].sort((left, right) =>
            left.id < right.id ? -1 : left.id > right.id ? 1 : 0
        )
        const files: TypegenFile[] = []
        for (const entry of entries)
            if (entry.catalogue !== null)
                files.push(
                    generated(
                        path.join(
                            this.#output,
                            'types',
                            entry.id,
                            'schema.d.ts'
                        ),
                        schemaFile(
                            entry.id,
                            entry.catalogue,
                            this.#options.documentation,
                            entry.packageTokens ?? []
                        )
                    )
                )
        files.push(
            generated(
                path.join(this.#output, 'types', 'entries.d.ts'),
                entriesFile(entries.map((entry) => entry.id))
            )
        )
        files.push(
            generated(
                path.join(this.#output, 'env.d.ts'),
                envFile(input.defaultEntry, input.origin, entries)
            )
        )
        return files
    }
}

function generated(file: string, content: string): TypegenFile {
    return { path: file, content: `${GENERATED_BANNER}\n${content}` }
}

/**
 * An entry's schema: its style keys, written with the entry's slot (`TxEntrySlot`) so a `.ref` of `tx.css.variable`
 * matches its key's `TxVariableRef` type exactly, and the catalogue layer's other declarations. The keys carry no type
 * parameter: an instantiation of every key's union per entry is what an editor request would pay for one.
 */
function schemaFile(
    entry: string,
    catalogue: Pick<CatalogueTypes, 'id' | 'properties'>,
    documentation: boolean,
    packageTokens: readonly PackageTokenTypes[]
): string {
    const file = (name: string) =>
        JSON.stringify(`../catalogue/${catalogue.id}/${name}`)
    const slot = `import("@tailwind-x/core/internal").TxEntrySlot<${JSON.stringify(entry)}>`
    return [
        'import type { TxMemberRef, TxOneOrMany, TxRawCandidate, TxVariableRef } from "@tailwind-x/core";',
        `import type { GeneratedDynamicKeys, GeneratedKnownVariants, GeneratedUnclassifiedUtilities, GeneratedUnclassifiedUtilityForms } from ${file('properties.js')};`,
        `import type { GeneratedNativeSurface, GeneratedThemeNamespaceCapabilities } from ${file('theme.js')};`,
        `import type { GeneratedContractCoverage, GeneratedContractRequirements, GeneratedContractProperties } from ${file('contracts.js')};`,
        ...catalogue.properties.imports.map(
            ({ name, file: source }) =>
                `import type * as ${name} from ${file(source.replace(/\.d\.ts$/u, '.js'))};`
        ),
        '',
        `type Entry = ${slot};`,
        '',
        ...(documentation ? [STYLE_PRIMER] : []),
        `export interface GeneratedStyleProperties {\n${catalogue.properties.members}\n}`,
        '',
        'export interface GeneratedSchema {',
        '  readonly Properties: GeneratedStyleProperties;',
        '  readonly ContractCoverage: GeneratedContractCoverage;',
        '  readonly ContractRequirements: GeneratedContractRequirements;',
        '  readonly ContractProperties: GeneratedContractProperties<Entry>;',
        '  readonly KnownVariants: GeneratedKnownVariants;',
        '  readonly DynamicKeys: GeneratedDynamicKeys;',
        '  readonly KeyName: keyof GeneratedStyleProperties;',
        '  readonly ThemeNamespaceCapabilities: GeneratedThemeNamespaceCapabilities;',
        '  readonly UnclassifiedUtilities: GeneratedUnclassifiedUtilities | GeneratedUnclassifiedUtilityForms;',
        '  readonly NativeSurface: GeneratedNativeSurface<Entry>;',
        `  readonly PackageTokens: ${packageTokenShapes(packageTokens)};`,
        '}',
        '',
    ].join('\n')
}

/** The doc block on `GeneratedStyleProperties`: the rules every key's own block leaves out. */
const STYLE_PRIMER = docBlock([
    'The style keys of this entry. A key is a CSS property, in its CSS-in-JS name (`backgroundColor`); a class goes under',
    'the key of the property it sets; one that sets several, under their shorthand or its lead property (`size-4`: `width`).',
    'Last write wins per key and variant path; a later class also removes an earlier one in another key that sets the',
    'same property. A value no class has is an arbitrary property under its key: `width: "[width:13px]"`.',
    'Variants are `$name` keys holding a style (`$hover: { color: "text-white" }`); `utilities` takes the classes that set',
    "no property. Every key also takes `tx.css.raw()`; each key's own block lists its classes and other forms.",
    '@see https://tailwindcss.com/docs',
])

function entriesFile(ids: readonly string[]): string {
    return `${ids
        .map((id) =>
            [
                `declare module ${JSON.stringify(`@tailwind-x/core/entries/${id}`)} {`,
                '  export const tx: import("@tailwind-x/core").TxApi<',
                `    import(${JSON.stringify(`./${id}/schema.js`)}).GeneratedSchema,`,
                `    import("@tailwind-x/core/internal").TxEntrySlot<${JSON.stringify(id)}>`,
                '  >;',
                '  /** The types of the root `tx` namespace: `tx.Infer<typeof recipe>`, `tx.Infer<typeof contract>`. */',
                '  export namespace tx {',
                '    export type Infer<Artifact extends import("@tailwind-x/core").TxInferable<unknown>> = import("@tailwind-x/core").tx.Infer<Artifact>;',
                '  }',
                '}',
            ].join('\n')
        )
        .join('\n')}\n`
}

/** A token tree as a type: a group an object type, a leaf `TxTokenSlot`. */
function tokenTreeType(group: PortableTokenGroup): string {
    return `{ ${group.entries
        .map(
            (entry) =>
                `readonly ${JSON.stringify(entry.name)}: ${entry.value.kind === 'group' ? tokenTreeType(entry.value) : 'import("@tailwind-x/core/internal").TxTokenSlot'};`
        )
        .join(' ')} }`
}

/**
 * `tx.packageTokens()`'s accepted names (library reference D), by package, each with its contract's tree: a group is
 * an object type, a leaf `TxTokenSlot`, so the returned contract is typed as a local one of the same tree.
 */
function packageTokenShapes(packages: readonly PackageTokenTypes[]): string {
    if (packages.length === 0) return '{}'
    return [
        '{',
        ...packages.flatMap((item) => [
            `    readonly ${JSON.stringify(item.packageName)}: {`,
            ...item.names.map(
                (name) =>
                    `      readonly ${JSON.stringify(name.name)}: ${tokenTreeType(name.groups)};`
            ),
            '    };',
        ]),
        '  }',
    ].join('\n')
}

function schemaOf(id: string): string {
    return `import(${JSON.stringify(`./types/${id}/schema.js`)}).GeneratedSchema`
}

/**
 * The project's entry point: it fills in `Project` and `ProjectEntries` of `@tailwind-x/core/internal`, which
 * `@tailwind-x/core` reads. The root import is typed for the default entry once its types exist; until then (an
 * `--entry` selection without it) it keeps the unprepared marker.
 */
function envFile(
    defaultEntry: string,
    origin: string | undefined,
    entries: readonly { readonly id: string }[]
): string {
    const project = entries.some((entry) => entry.id === defaultEntry)
        ? [
              '  interface Project {',
              `    readonly schema: ${schemaOf(defaultEntry)};`,
              `    readonly entryId: ${JSON.stringify(defaultEntry)};`,
              ...(origin === undefined
                  ? []
                  : [`    readonly origin: ${JSON.stringify(origin)};`]),
              '  }',
          ]
        : []
    return [
        '/// <reference path="./types/entries.d.ts" />',
        'declare module "@tailwind-x/core/internal" {',
        ...project,
        '  interface ProjectEntries {',
        ...entries.map(
            (entry) =>
                `    readonly ${JSON.stringify(entry.id)}: ${schemaOf(entry.id)};`
        ),
        '  }',
        '}',
        'export {};',
        '',
    ].join('\n')
}
