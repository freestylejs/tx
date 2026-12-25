/**
 * The catalogue layer (architecture §5, §8): the declarations a state's knowledge alone decides, rendered once per knowledge
 * digest and shared by every entry of that state. `forms.d.ts` holds the shared patterns and value sets, `keys.d.ts`
 * (or `keys-<domain>.d.ts`) each key's classes and forms, `properties.d.ts` the known variants, the classes written
 * under `utilities` and the keys `tx.css.variable` accepts, and `theme.d.ts` the theme namespaces, the native surface
 * and the tokens each key takes. The style keys themselves are the entry layer's (`EntryProperties`): each entry's
 * schema declares them with its own id written in, so its raw classes, variable and token references are its own.
 */
import {
    keyArbitraryProperties,
    TX_DIRECTION_GROUPS,
    TX_KEY_NAMES,
} from '@tailwind-x/model'
import type { Catalogue } from './catalogue.ts'
import { ContractRenderer } from './contract_renderer.ts'
import type { CatalogueAnswers } from './typegen.ts'
import { KeyDocs } from './key_docs.ts'
import { hasRootForms, type KeyFormTable, renderForms } from './key_forms.ts'
import { code, docBlock, leadOf, literalUnion, typeName } from './text.ts'
import {
    type ContractToken,
    ThemeRenderer,
    type TokenRefSet,
} from './tokens.ts'
import { ValueSetPool, ValueSets } from './value_sets.ts'
import { knownVariants } from './variants.ts'

export interface CatalogueOptions {
    /** Write each domain's keys to its own file (`typegen.splitByDomain`). */
    readonly splitByDomain: boolean
    /** Doc comments on keys and variants (`typegen.documentation`). */
    readonly documentation: boolean
    /** Type direct arbitrary values (`strict.disableArbitraryLiteral` turns them off). */
    readonly arbitrary: boolean
    /** `false` under `dynamicValues.mode: "forbid"`: no key is a dynamic key (absent: variables allowed). */
    readonly variables?: false
}

/** A file of a layer, relative to the layer's directory. */
export interface LayerFile {
    readonly path: string
    readonly content: string
}

/**
 * The style keys an entry's schema declares, as the catalogue decides them (architecture §5): the interface's members, which
 * name the entry as `Entry`, and the catalogue files they read, each as `import type * as <name>`. The entry layer
 * writes them with `type Entry = TxEntrySlot<"<id>">`, so no entry instantiates a generic interface of 400 keys.
 */
export interface EntryProperties {
    readonly imports: readonly {
        readonly name: string
        readonly file: string
    }[]
    readonly members: string
}

/** What the catalogue renderer gives: the layer's files and the entry layer's style keys. */
export interface RenderedCatalogue {
    readonly files: readonly LayerFile[]
    readonly properties: EntryProperties
}

/** The keys a style object may set; `utilities` is the facade's own member. */
const STYLE_KEYS: readonly string[] = TX_KEY_NAMES.filter(
    (key) => key !== 'utilities'
)

/** Arbitrary properties under `utilities`: custom and vendor-prefixed ones (`[--gap:1px]`). */
const UTILITIES_PROPERTIES = '`-${string}`'

const DOMAINS = ['layout', 'misc', 'spacing', 'typography'] as const

/** The one domain of a key under `splitByDomain`. */
export function domainOf(key: string): (typeof DOMAINS)[number] {
    if (/padding|margin|gap/u.test(key)) return 'spacing'
    if (/color|font|lineHeight/u.test(key)) return 'typography'
    if (/width|height|display|position|align|justify|flex|zIndex/u.test(key))
        return 'layout'
    return 'misc'
}

export class CatalogueRenderer {
    readonly #catalogue: Catalogue
    readonly #forms: KeyFormTable
    readonly #dynamic: ReadonlySet<string>
    readonly #options: CatalogueOptions
    readonly #sets: ValueSets
    readonly #tokens: ReadonlyMap<string, readonly TokenRefSet[]>
    readonly #theme: ThemeRenderer
    readonly #contracts: ContractRenderer
    readonly #lead: string

    /**
     * `dynamic`: the keys `tx.css.variable` accepts (`DynamicKeyTable`); `tokens`: each key's tokens (`TokenKeyTable`);
     * `theme`: the renderer of `theme.d.ts`, over the state's surface.
     */
    constructor(
        catalogue: Catalogue,
        forms: KeyFormTable,
        dynamic: readonly string[],
        tokens: ReadonlyMap<string, readonly TokenRefSet[]>,
        contractTokens: readonly ContractToken[],
        answers: Pick<CatalogueAnswers, 'admission'>,
        theme: ThemeRenderer,
        options: CatalogueOptions
    ) {
        this.#catalogue = catalogue
        this.#forms = forms
        this.#dynamic = new Set(dynamic)
        this.#tokens = tokens
        this.#theme = theme
        this.#options = options
        this.#lead = leadOf(catalogue.summary.prefix)
        const pool = new ValueSetPool()
        this.#sets = new ValueSets(
            catalogue,
            [...STYLE_KEYS, 'utilities'],
            pool
        )
        this.#contracts = new ContractRenderer(
            catalogue,
            forms,
            answers,
            contractTokens,
            theme,
            options,
            pool
        )
    }

    render(): RenderedCatalogue {
        const byFile = new Map<string, string[]>()
        for (const key of STYLE_KEYS) {
            const file = this.#keysFile(key)
            const list = byFile.get(file) ?? []
            list.push(
                `export type ${typeName(key)} = ${this.#sets.render(key)};`,
                `export type ${typeName(key)}Forms = ${this.#keyForms(key)};`
            )
            byFile.set(file, list)
        }
        const files: LayerFile[] = [
            { path: 'forms.d.ts', content: this.#formsFile() },
        ]
        for (const [file, lines] of [...byFile].sort(([left], [right]) =>
            left < right ? -1 : 1
        ))
            files.push({
                path: file,
                content: `${this.#formsImport()}\n\n${lines.join('\n')}\n`,
            })
        files.push({ path: 'properties.d.ts', content: this.#propertiesFile() })
        const properties = this.#styleProperties()
        files.push({
            path: 'contracts.d.ts',
            content: this.#contracts.render(
                properties.imports,
                (key) => `${this.#namespace(key)}.${typeName(key)}`
            ),
        })
        // After the style keys, which name the token aliases the theme file declares.
        files.push({ path: 'theme.d.ts', content: this.#theme.render() })
        return { files, properties }
    }

    #keysFile(key: string): string {
        return this.#options.splitByDomain
            ? `keys-${domainOf(key)}.d.ts`
            : 'keys.d.ts'
    }

    #namespace(key: string): string {
        return this.#options.splitByDomain
            ? `Keys${typeName(domainOf(key))}`
            : 'Keys'
    }

    #formsImport(): string {
        const names = [
            'TxArbitraryForm',
            'TxForm',
            'TxImportantForm',
            'TxPropertyForm',
            'TxPropertyKey',
            'TxVariantForm',
            ...this.#sets.sets.map((_set, index) => `TxValueSet${index}`),
        ]
        return `import type { ${names.join(', ')} } from "./forms.js";`
    }

    /** The shared patterns. Each is written after the theme prefix, which is part of a class's name and no variant. */
    #formsFile(): string {
        const lead = this.#lead
        return [
            '/** Brands a pattern so TypeScript keeps the catalog literals it matches, which editor completion lists. */',
            'export type TxForm = { readonly __txForm?: never };',
            '/** The important flag in either position (`p-4!`, `!p-4`); the compiler checks the utility. */',
            `export type TxImportantForm = (\`${lead}\${string}!\` & TxForm) | (\`${lead}!\${string}\` & TxForm);`,
            '/** A variant prefix (`hover:bg-red-500`), the nested form of the value; the compiler checks both parts. */',
            `export type TxVariantForm = \`${lead}\${string}:\${string}\` & TxForm;`,
            '/** Arbitrary values and modifiers; the compiler checks the key. */',
            `export type TxArbitraryForm = ${['-[${string}]', '-(${string})', '/[${string}]', '/(${string})'].map((value) => `(\`${lead}\${string}${value}\` & TxForm)`).join(' | ')};`,
            '/** An arbitrary property of the key, also vendor-prefixed (`[-webkit-line-clamp:2]`). */',
            `export type TxPropertyForm<Property extends string> = (\`${lead}[\${Property}:\${string}]\` & TxForm) | (\`${lead}[-\${string}-\${Property}:\${string}]\` & TxForm);`,
            '/** The forms of a key no class of this install is under: any `[…]`, `!` or variant form; the compiler checks the key. */',
            'export type TxPropertyKey<Property extends string> = TxPropertyForm<Property> | TxImportantForm | TxVariantForm;',
            ...this.#sets.sets.map(
                (set, index) =>
                    `export type TxValueSet${index} = ${set.literal};`
            ),
            '',
        ].join('\n')
    }

    /** The style keys' members and the catalogue files they read (`EntryProperties`). */
    #styleProperties(): EntryProperties {
        const fileOf = new Map<string, string>()
        for (const key of STYLE_KEYS)
            if (!fileOf.has(this.#namespace(key)))
                fileOf.set(this.#namespace(key), this.#keysFile(key))
        const docs = this.#options.documentation
            ? new KeyDocs(this.#catalogue, STYLE_KEYS)
            : null
        const members = STYLE_KEYS.map((key) => {
            const values = [
                `${this.#namespace(key)}.${typeName(key)}`,
                `${this.#namespace(key)}.${typeName(key)}Forms`,
                ...this.#references(key),
            ]
            const doc =
                docs === null
                    ? ''
                    : `${docs.render(key, {
                          functional: this.#forms.formsOf(key).functional,
                          arbitrary: this.#options.arbitrary,
                          tokenGroups: [
                              ...new Set(
                                  (this.#tokens.get(key) ?? []).map(
                                      (set) => set.group
                                  )
                              ),
                          ],
                          variable: this.#dynamic.has(key),
                      })}\n`
            return `${doc}  readonly ${JSON.stringify(key)}?: TxOneOrMany<${values.join(' | ')}>;`
        })
        const imports = [
            ...[...fileOf]
                .sort(([left], [right]) => (left < right ? -1 : 1))
                .map(([name, file]) => ({ name, file })),
            ...(this.#tokens.size > 0
                ? [{ name: 'Theme', file: 'theme.d.ts' }]
                : []),
        ]
        return { imports, members: members.join('\n') }
    }

    #propertiesFile(): string {
        // The static variants whose CSS styles another element, as the host placed them (`variantTargets`).
        const elsewhere = new Map(
            this.#catalogue.summary.variantTargets.map((target) => [
                target.variant,
                target.selector,
            ])
        )
        const variants = knownVariants(this.#catalogue.summary).map(
            ({ alias, segment }) => {
                const selector = elsewhere.get(segment)
                const doc = this.#options.documentation
                    ? `${docBlock([
                          selector === undefined
                              ? `Variant ${code(segment)}.`
                              : `Variant ${code(segment)}: it styles ${code(selector)}, another element, so no Style Contract takes it.`,
                      ])}\n`
                    : ''
                const capability =
                    selector === undefined
                        ? 'GeneratedSelfVariant'
                        : `GeneratedOtherVariant<${JSON.stringify(selector)}>`
                return `${doc}  readonly ${JSON.stringify(alias)}: ${capability};`
            }
        )
        return [
            this.#formsImport(),
            '',
            '/** What a variant targets: the element itself, which a Style Contract value may use, or another element at `Selector` (TX1302 in a contract). */',
            'type GeneratedSelfVariant = { readonly targets: readonly ["self"]; readonly contexts: readonly string[] };',
            'type GeneratedOtherVariant<Selector extends string> = { readonly targets: readonly [Selector]; readonly contexts: readonly string[] };',
            '',
            `export type GeneratedUnclassifiedUtilities = ${this.#sets.render('utilities')};`,
            '',
            `export type GeneratedUnclassifiedUtilityForms = ${renderForms(this.#forms.formsOf('utilities'), this.#options.arbitrary, UTILITIES_PROPERTIES, this.#lead)};`,
            '',
            `export interface GeneratedKnownVariants {\n${variants.join('\n')}\n}`,
            '',
            ...this.#documented(
                'The keys `tx.css.variable` accepts: those with a utility root that takes a variable of the key.'
            ),
            `export type GeneratedDynamicKeys = ${literalUnion([...this.#dynamic])};`,
            '',
        ].join('\n')
    }

    /** A one-line doc comment, when `documentation` is on. */
    #documented(line: string): readonly string[] {
        return this.#options.documentation ? [docBlock([line])] : []
    }

    /**
     * The references a key takes beside its classes (keys-and-merging §5): a `tx.css.raw()` class, checked at build like
     * a string; the tokens the key takes; when a variable of the key exists, its `.ref`; and `tx.member(P, ref)` of
     * those tokens and that variable for each direction `P` of the key's group. Whether a direction's root takes the
     * token or variable is checked at build (TX1263).
     */
    #references(key: string): readonly string[] {
        const references = ['TxRawCandidate<string, Entry>']
        const tokens = this.#theme
            .tokenRefs(this.#tokens.get(key) ?? [])
            .map((name) => `Theme.${name}<Entry>`)
        const values = [
            ...tokens,
            ...(this.#dynamic.has(key)
                ? [`TxVariableRef<${JSON.stringify(key)}, Entry>`]
                : []),
        ]
        references.push(...values)
        const directions = (TX_DIRECTION_GROUPS[key] ?? []).filter(
            (property) => property !== key
        )
        if (directions.length > 0 && values.length > 0)
            references.push(
                `TxMemberRef<${literalUnion(directions)}, ${values.join(' | ')}>`
            )
        return references
    }

    /**
     * A key's forms: its patterns when it has classes or root forms (`renderForms`); otherwise its arbitrary
     * properties alone, written `[property:value]` (`TxPropertyKey`), or none.
     */
    #keyForms(key: string): string {
        const forms = this.#forms.formsOf(key)
        const properties = literalUnion(keyArbitraryProperties(key))
        if (this.#catalogue.classesOf(key).length > 0 || hasRootForms(forms))
            return renderForms(
                forms,
                this.#options.arbitrary,
                properties,
                this.#lead
            )
        return this.#options.arbitrary && properties !== 'never'
            ? `TxPropertyKey<${properties}>`
            : 'never'
    }
}
