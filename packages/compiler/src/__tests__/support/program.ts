/**
 * Test support: module analyses written by hand over a real source text, and an explicit fact table. The facts here
 * are doubles of what the host derives from Tailwind (their truth is tested in model and tailwind); these tests prove
 * what the compiler does with facts.
 */
import type {
    ClassesNode,
    ModuleAnalysis,
    Range,
    StyleEntry,
    StyleNode,
    TxCall,
    ValueNode,
} from '@tailwind-x/frontend'
import {
    type ClassFact,
    declarationCells,
    type FactDeclaration,
    type NearestClass,
    selectsOtherElement,
    type ThemeSurface,
} from '@tailwind-x/model'
import { CLASS_NARROWABLE, CLASS_NARROWER } from '@tailwind-x/model'
import {
    bundleId,
    type FactAnswer,
    type FactSource,
    type StateFacts,
    type UsedClass,
} from '../../facts.ts'

export { CLASS_NARROWABLE, CLASS_NARROWER }

export interface FactSpec {
    /** A key name, `utilities`, `marker`, or `unavailable` (Tailwind parses it, the state emits no CSS; see `nearest`). */
    readonly key: string
    readonly cells: readonly string[]
    /** An unavailable class's nearest classes, as the host spells them. */
    readonly nearest?: readonly NearestClass[]
    /** The base is a finite spelling the catalogue does not list. */
    readonly unlisted?: boolean
    readonly flags?: number
    readonly target?: string
    readonly properties?: readonly string[]
    /** The variables the class reads (a probe `w-(--tx-probe)` reads `--tx-probe`). */
    readonly variables?: readonly string[]
    /** What it declares, for bundle checks (TX1211): `[property, value]`, CSS-in-JS names, at the element. */
    readonly declarations?: readonly (readonly [string, string])[]
    /** Its position in the stylesheet's order, which a bundle's `getClassOrder` reports; none when absent. */
    readonly order?: number
    /** What the host reports for it under any variant, standing for a compile this table cannot run. */
    readonly variantTarget?: string
}

/**
 * A fact table over base classes; a written candidate's variants and `!` are parsed as Tailwind writes them. A
 * `<root>-(*)` entry stands for the root's dynamic template: `<root>-(--v)` takes its spec and reads `--v`.
 */
export class TableFacts implements FactSource {
    readonly #table: ReadonlyMap<string, FactSpec>
    readonly asked = new Set<string>()
    readonly #ordered = new Set<string>()

    constructor(table: Readonly<Record<string, FactSpec>>) {
        this.#table = new Map(Object.entries(table))
    }

    fact(candidate: string): FactAnswer | undefined {
        this.asked.add(candidate)
        const parts = splitVariants(candidate)
        const written = parts.at(-1)!
        const important = written.endsWith('!')
        const base = important ? written.slice(0, -1) : written
        const spec = this.#spec(base)
        if (spec?.key === 'unavailable')
            return {
                ok: false,
                reason: `"${base}" emits no CSS in this stylesheet`,
                unavailable: true,
                nearest: [...(spec.nearest ?? [])],
            }
        if (!spec)
            return {
                ok: false,
                reason: `"${base}" is not a utility`,
                unavailable: false,
                nearest: [],
            }
        const fact: ClassFact = {
            candidate: base,
            important: false,
            key:
                spec.key === 'utilities'
                    ? { kind: 'utilities', reason: 'no-property' }
                    : spec.key === 'marker'
                      ? { kind: 'utilities', reason: 'marker' }
                      : { kind: 'key', key: spec.key },
            target: spec.target ?? '',
            properties: spec.properties ?? [spec.key],
            declarations: (spec.declarations ?? []).map(
                ([property, value]): FactDeclaration => ({
                    property,
                    value,
                    important: false,
                    target: spec.target ?? '',
                    condition: '',
                    link: false,
                    cells: declarationCells({ property, link: false }),
                    readers: [],
                })
            ),
            omitted: [],
            cells: [{ target: spec.target ?? '', cells: spec.cells }],
            variables: spec.variables ?? [],
        }
        const variants = parts.slice(0, -1)
        const used: UsedClass = {
            candidate,
            variants,
            base,
            important,
            fact,
            flags: spec.flags ?? 0,
            variantTarget:
                (spec.target ?? '') !== '' || variants.length === 0
                    ? null
                    : (spec.variantTarget ?? variantTargetOf(variants)),
        }
        return { ok: true, used, unlisted: spec.unlisted ?? false }
    }

    /** The session asking the host for these bundles' order. */
    ask(bundles: readonly (readonly string[])[]): void {
        for (const bundle of bundles) this.#ordered.add(bundleId(bundle))
    }

    order(
        bundle: readonly string[]
    ): ReadonlyMap<string, bigint | null> | undefined {
        if (!this.#ordered.has(bundleId(bundle))) return undefined
        return new Map(
            bundle.map((candidate) => {
                const written = splitVariants(candidate).at(-1)!
                const base = written.endsWith('!')
                    ? written.slice(0, -1)
                    : written
                const order = this.#spec(base)?.order
                return [candidate, order === undefined ? null : BigInt(order)]
            })
        )
    }

    #spec(base: string): FactSpec | undefined {
        const exact = this.#table.get(base)
        if (exact) return exact
        const template = /^(.+)-\((--[\w-]+)\)$/u.exec(base)
        if (template === null) return undefined
        const spec = this.#table.get(`${template[1]}-(*)`)
        return spec && { ...spec, variables: [template[2]!] }
    }
}

/**
 * Where a candidate's variants put its CSS, as the host reads it from Tailwind's compile: `placeholder` styles
 * `&::placeholder`; an arbitrary selector variant its selector when it selects another element (model's own rule).
 * Tailwind writes an arbitrary selector without `&` as `&:is(…)`, a condition on the element itself.
 */
function variantTargetOf(variants: readonly string[]): string | null {
    for (const variant of variants) {
        if (variant === 'placeholder') return '&::placeholder'
        if (!variant.startsWith('[') || variant.startsWith('[@')) continue
        const written = variant.slice(1, -1).replaceAll('_', ' ')
        const selector = written.includes('&') ? written : `&:is(${written})`
        if (selectsOtherElement(selector)) return selector
    }
    return null
}

/**
 * Splits `md:hover:[--x:1px]` at the colons outside every nesting, as Tailwind's `segment()` does: escapes and quoted
 * runs are skipped, `(`, `[`, `{` nest until their matching closer.
 */
function splitVariants(candidate: string): string[] {
    const parts: string[] = []
    const closers: string[] = []
    let start = 0
    for (let index = 0; index < candidate.length; index += 1) {
        const character = candidate[index]!
        if (closers.length === 0 && character === ':') {
            parts.push(candidate.slice(start, index))
            start = index + 1
        } else if (character === '\\') index += 1
        else if (character === "'" || character === '"') {
            while (++index < candidate.length) {
                const next = candidate[index]
                if (next === '\\') index += 1
                else if (next === character) break
            }
        } else if (character === '(') closers.push(')')
        else if (character === '[') closers.push(']')
        else if (character === '{') closers.push('}')
        else if (character === closers.at(-1)) closers.pop()
    }
    parts.push(candidate.slice(start))
    return parts
}

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never

/** `$name` keys and the segments they stand for, as model's `knownVariants` gives them. */
const VARIANTS = new Map([
    ['hover', 'hover'],
    ['md', 'md'],
    ['focus', 'focus'],
    ['focusVisible', 'focus-visible'],
    ['placeholder', 'placeholder'],
    ['dark', 'dark'],
])

/** A key's functional roots, as the catalogue gives them (UTF-8 order). */
const ROOTS = new Map<string, readonly string[]>([
    ['width', ['size', 'w']],
    ['padding', ['p', 'px', 'py']],
    ['color', ['text']],
    ['backgroundColor', ['bg']],
    ['borderColor', ['border']],
    ['fontSize', ['text']],
    ['boxShadow', ['ring', 'shadow']],
    ['animation', ['animate']],
])

/**
 * A Level 1 theme surface standing for what `themeSurface` reads from Tailwind's evidence: namespaces, their exposure
 * and keys, and a few of Tailwind's own default theme keys.
 */
export const SURFACE: ThemeSurface = {
    prefix: null,
    namespaces: [
        { namespace: '--animate', exposure: 'resource', keys: ['animation'] },
        { namespace: '--breakpoint', exposure: 'build-static', keys: [] },
        {
            namespace: '--color',
            exposure: 'runtime',
            keys: ['backgroundColor', 'borderColor', 'boxShadow', 'color'],
        },
        {
            namespace: '--container',
            exposure: 'build-static',
            keys: ['maxWidth'],
        },
        {
            namespace: '--ease',
            exposure: 'runtime',
            keys: ['transitionTimingFunction'],
        },
        { namespace: '--font', exposure: 'runtime', keys: ['fontFamily'] },
        {
            namespace: '--font-weight',
            exposure: 'runtime',
            keys: ['fontWeight'],
        },
        { namespace: '--radius', exposure: 'runtime', keys: ['borderRadius'] },
        { namespace: '--shadow', exposure: 'runtime', keys: ['boxShadow'] },
        {
            namespace: '--spacing',
            exposure: 'runtime',
            keys: ['padding', 'width'],
        },
        { namespace: '--text', exposure: 'runtime', keys: ['fontSize'] },
    ],
    defaults: [
        '--breakpoint-md',
        '--color-red-500',
        '--color-zinc-200',
        '--radius-lg',
        '--text-xs',
        '--text-xs--line-height',
    ],
    defaultValues: {
        '--breakpoint-md': '48rem',
        '--color-red-500': 'red',
        '--color-zinc-200': 'silver',
        '--radius-lg': '0.5rem',
        '--text-xs': '0.75rem',
        '--text-xs--line-height': 'calc(1 / 0.75)',
    },
}

/** The roots that request each namespace among their value theme keys (model `tokenRoots`). */
const TOKEN_ROOTS = new Map<string, readonly string[]>([
    ['--color', ['bg', 'border', 'ring', 'shadow', 'text']],
    ['--spacing', ['p', 'px', 'py', 'size', 'w']],
    ['--text', ['text']],
    ['--shadow', ['shadow']],
    ['--animate', ['animate']],
])

export const STATE: StateFacts = {
    variantSegment: (name) => VARIANTS.get(name) ?? null,
    variantNames: [...VARIANTS.keys()],
    variantTargets: new Map([['&::placeholder', 'placeholder']]),
    prefix: null,
    rootsOf: (key) => ROOTS.get(key) ?? [],
    theme: SURFACE,
    tokenRoots: (namespace) => TOKEN_ROOTS.get(namespace) ?? [],
}

/** A style spec: a key's class or classes, or a `$variant` nested spec. */
export type StyleSpec = {
    readonly [key: string]: string | readonly string[] | StyleSpec
}

/** Builds analyses whose ranges point into `source`, found by searching for each snippet in order. */
export class ModuleWriter {
    readonly source: string
    #cursor = 0
    readonly #calls: TxCall[] = []
    readonly #bindings: ModuleAnalysis['bindings'][number][] = []
    readonly #exports: ModuleAnalysis['exports'][number][] = []
    readonly #imports: ModuleAnalysis['imports'][number][] = []

    constructor(source: string) {
        this.source = source
    }

    /** The range of the next occurrence of `snippet` at or after the cursor. */
    find(snippet: string): Range {
        const start = this.source.indexOf(snippet, this.#cursor)
        if (start < 0)
            throw new Error(`"${snippet}" not found after ${this.#cursor}`)
        this.#cursor = start + 1
        return [start, start + snippet.length]
    }

    /** The range of `snippet` searched from the beginning (does not move the cursor). */
    at(snippet: string): Range {
        const start = this.source.indexOf(snippet)
        if (start < 0) throw new Error(`"${snippet}" not found`)
        return [start, start + snippet.length]
    }

    style(spec: StyleSpec, range: Range): StyleNode {
        const entries: StyleEntry[] = Object.entries(spec).map(
            ([key, value]): StyleEntry => {
                if (key.startsWith('$')) {
                    const nested = value as StyleSpec
                    return {
                        kind: 'variant',
                        name: key.slice(1),
                        nameRange: range,
                        style: this.style(nested, range),
                        range,
                    }
                }
                const list =
                    typeof value === 'string'
                        ? [value]
                        : (value as readonly string[])
                const classes: ClassesNode = {
                    kind: 'classes',
                    values: list.map((text) => ({
                        kind: 'class',
                        value: text,
                        range,
                        literal: null,
                    })),
                    range,
                }
                return {
                    kind: 'write',
                    key,
                    keyRange: range,
                    value: classes,
                    range,
                }
            }
        )
        return { kind: 'style', entries, range }
    }

    /** `const <name> = tx.style({...})` found at `snippet`. */
    styleCall(name: string | null, spec: StyleSpec, snippet: string): number {
        const range = this.find(snippet)
        return this.#push(
            {
                method: 'style',
                style: this.style(spec, range),
                range,
                declaration: name,
            },
            name
        )
    }

    createCall(
        name: string,
        members: Readonly<Record<string, StyleSpec>>,
        snippet: string
    ): number {
        const range = this.find(snippet)
        return this.#push(
            {
                method: 'create',
                members: Object.entries(members).map(([member, spec]) => ({
                    name: member,
                    nameRange: range,
                    style: this.style(spec, range),
                })),
                range,
                declaration: name,
            },
            name
        )
    }

    useCall(
        method: 'props' | 'className' | 'compose',
        args: readonly ValueNode[],
        snippet: string
    ): number {
        const range = this.find(snippet)
        return this.#push({ method, args, range, declaration: null }, null)
    }

    local(name: string): ValueNode {
        return { kind: 'local', name, range: this.at(name) }
    }

    member(object: ValueNode, name: string): ValueNode {
        return {
            kind: 'member',
            object,
            name,
            nameRange: object.range,
            range: object.range,
        }
    }

    when(test: string, value: ValueNode): ValueNode {
        return {
            kind: 'when',
            test: this.at(test),
            value,
            range: this.at(test),
        }
    }

    dynamic(snippet: string): ValueNode {
        return { kind: 'dynamic', range: this.at(snippet) }
    }

    import(specifier: string, names: Readonly<Record<string, string>>): number {
        this.#imports.push({
            form: 'static',
            specifier,
            names: Object.entries(names).map(([local, imported]) => ({
                imported,
                local,
            })),
            namespace: null,
            range: this.at(specifier),
        })
        return this.#imports.length - 1
    }

    importedBinding(name: string, importIndex: number, imported: string): void {
        this.#bindings.push({
            name,
            value: {
                kind: 'import',
                import: importIndex,
                name: imported,
                range: this.at(name),
            },
            range: this.at(name),
        })
    }

    export(name: string, local = name): void {
        this.#exports.push({ kind: 'local', name, local })
    }

    analysis(): ModuleAnalysis {
        const facade = this.source.indexOf('import { tx }')
        return {
            format: 1,
            source: 'sha256:test',
            facade:
                facade < 0
                    ? null
                    : {
                          specifier: '@tailwind-x/core',
                          locals: ['tx'],
                          references: [],
                          ranges: [
                              [facade, this.source.indexOf('\n', facade) + 1],
                          ],
                      },
            imports: this.#imports,
            opaqueImports: false,
            bindings: this.#bindings,
            exports: this.#exports,
            calls: this.#calls,
            owned: this.#calls.map((call) => call.range),
            projection: this.source,
            diagnostics: [],
            rawUses: [],
            contractUses: [],
        }
    }

    #push(call: WithoutId<TxCall>, name: string | null): number {
        const id = this.#calls.length
        this.#calls.push({ ...call, id } as TxCall)
        if (name !== null)
            this.#bindings.push({
                name,
                value: { kind: 'call', call: id, range: call.range },
                range: call.range,
            })
        return id
    }
}
