import type {
    KeyframeStep,
    Range,
    ThemeScalar,
    ThemeValues,
} from '@tailwind-x/frontend'
import type {
    ThemeSurface,
    TxDiagnosticFields,
    TxErrorCode,
} from '@tailwind-x/model'
import type { ContractLeaf, TokenContract } from './contracts.ts'
import type { NativeDefaults, NativeIdentity } from './native_defaults.ts'
import {
    backingVariable,
    groupNamespace,
    keyframesName,
    themeVariable,
} from './names.ts'
import {
    acceptsStructured,
    KEYFRAME_PROPERTY,
    KEYFRAME_SELECTOR,
    literalProblem,
    TEXT_COMPANIONS,
    unsafeText,
} from './value_kinds.ts'

/** One mode's value of a token, as CSS: the value, its text companions by suffix, and the tokens it reads. */
export interface ResolvedValue {
    readonly css: string
    readonly companions: ReadonlyMap<string, string>
    /** Theme variables of the tokens it reads (`--color-brand`), for the dependency graph (TX1258). */
    readonly reads: readonly string[]
    /** The `@keyframes` rule of an animation resource. */
    readonly keyframes: string | null
    /** The native namespace/name and certified closure, not a reference to a public token slot. */
    readonly native?: NativeIdentity
}

/** A problem of a value, at its range in the declaring module. */
export interface ValueProblem {
    readonly code: TxErrorCode
    readonly message: string
    readonly range: Range
    readonly fields: TxDiagnosticFields
}

/** How a `ref` scalar's static reference resolves: to a leaf of a contract, or why it does not. */
export type ReferenceTarget =
    | {
          readonly kind: 'leaf'
          readonly contract: TokenContract
          readonly leaf: ContractLeaf
      }
    | {
          readonly kind: 'problem'
          readonly code: TxErrorCode
          readonly reason: string
      }

/** What the resolver reads besides the value: the state's surface, the entry's scope and the reference designator. */
export interface ScalarContext {
    readonly surface: ThemeSurface
    readonly scope: string
    readonly natives: NativeDefaults
    /** Resolves `tokens.color.accent` written in `module`. */
    reference(scalar: ThemeScalar & { readonly kind: 'ref' }): ReferenceTarget
}

/**
 * Resolves a theme leaf's value to CSS (tokens-and-themes guide "Complete Theme Families", "Derived tokens", "Native
 * Tailwind theme primitives", "Structured values"), checking it against the leaf's value kind (TX1261, TX1262), its
 * references against the contract (TX1259) and native names against Tailwind's own defaults (TX1266, TX1267).
 */
export class ScalarResolver {
    readonly #context: ScalarContext
    readonly #contract: TokenContract
    readonly #defaults: ReadonlySet<string>
    readonly #problems: ValueProblem[]

    constructor(
        context: ScalarContext,
        contract: TokenContract,
        problems: ValueProblem[]
    ) {
        this.#context = context
        this.#contract = contract
        this.#defaults = new Set(context.surface.defaults)
        this.#problems = problems
    }

    /** The CSS of `scalar` (or a structured text value) for `leaf`, or `null` after reporting why it is none. */
    resolve(
        leaf: ContractLeaf,
        scalar: ThemeScalar | ThemeValues
    ): ResolvedValue | null {
        const fields = { namespace: leaf.namespace, tokenPath: leaf.path }
        if (leaf.kind === 'animation' && scalar.kind !== 'animation')
            return this.#none(
                'TX1262',
                `${tokenPath(leaf)} is an animation resource: write tx.css.animation({ value, keyframes }).`,
                scalar.range,
                fields
            )
        switch (scalar.kind) {
            case 'values':
                return this.#text(leaf, scalar)
            case 'literal': {
                const problem = literalProblem(leaf.kind, scalar.value)
                return problem === null
                    ? plain(String(scalar.value).trim())
                    : this.#none(
                          'TX1261',
                          `${tokenPath(leaf)}: ${problem}.`,
                          scalar.range,
                          fields
                      )
            }
            case 'token':
            case 'ref': {
                const target = this.#target(scalar)
                return target === null ? null : this.#read(target)
            }
            case 'native':
                return this.#native(leaf, scalar)
            case 'cssValue':
                return this.#expression(leaf, scalar)
            case 'shadow':
                return this.#structured(leaf, scalar, 'shadow', () =>
                    this.#layers(leaf, scalar.layers, scalar.range)
                )
            case 'cubicBezier':
                return this.#structured(leaf, scalar, 'cubicBezier', () =>
                    this.#bezier(leaf, scalar.args, scalar.range)
                )
            case 'family':
                return this.#structured(leaf, scalar, 'family', () =>
                    this.#layers(leaf, scalar.fonts, scalar.range)
                )
            case 'animation':
                return this.#animation(leaf, scalar)
        }
    }

    /** The leaf a builder path or a static reference names in this contract, or `null` after reporting it (TX1259). */
    #target(
        scalar: ThemeScalar & { readonly kind: 'token' | 'ref' }
    ): ContractLeaf | null {
        if (scalar.kind === 'token') {
            const leaf = this.#contract.leaf(scalar.path)
            if (leaf !== undefined) return leaf
            return this.#missing(scalar.path.join('.'), scalar.range)
        }
        const target = this.#context.reference(scalar)
        if (target.kind === 'problem')
            return this.#none(target.code, target.reason, scalar.range)
        if (target.contract !== this.#contract)
            return this.#missing(
                `${tokenPath(target.leaf)} of ${target.contract.id}`,
                scalar.range
            )
        return target.leaf
    }

    #missing(path: string, range: Range): null {
        return this.#none(
            'TX1259',
            `${path} is not a token of ${this.#contract.id}: a derived value reads tokens of its own contract.`,
            range
        )
    }

    /** `var()` of the token a value reads: its backing variable when it is runtime, else its theme variable. */
    #read(leaf: ContractLeaf): ResolvedValue {
        const variable = themeVariable(leaf.namespace, leaf.name)
        return {
            css:
                leaf.exposure === 'runtime'
                    ? `var(${backingVariable(this.#context.scope, leaf.namespace, leaf.name)})`
                    : staticRead(variable),
            companions: new Map(),
            reads: [variable],
            keyframes: null,
        }
    }

    /** The longest namespace of the surface that `variable` belongs to (`--text-shadow-xs` → `--text-shadow`). */
    #owner(variable: string): string | null {
        let owner: string | null = null
        for (const { namespace } of this.#context.surface.namespaces)
            if (
                variable.startsWith(`${namespace}-`) &&
                (owner === null || namespace.length > owner.length)
            )
                owner = namespace
        return owner
    }

    #native(
        leaf: ContractLeaf,
        scalar: ThemeScalar & { readonly kind: 'native' }
    ): ResolvedValue | null {
        const namespace = groupNamespace(scalar.namespace.value)
        const fields = { namespace: leaf.namespace, tokenPath: leaf.path }
        const exposure = this.#context.surface.namespaces.find(
            (item) => item.namespace === namespace
        )?.exposure
        if (leaf.exposure !== 'runtime' || exposure !== 'runtime')
            return this.#none(
                'TX1267',
                `t.native.${scalar.namespace.value}() cannot be read ${leaf.exposure === 'runtime' ? `: ${namespace} is ${exposure ?? 'not a namespace of this Tailwind'}` : `by ${tokenPath(leaf)}, a ${leaf.exposure} token`}; write a literal value.`,
                scalar.namespace.range,
                fields
            )
        const variable = themeVariable(namespace, scalar.name.value)
        // A default belongs to the longest namespace of the surface that owns it, as the types offer it:
        // `--text-shadow-xs` is a text shadow, not the `--text` name `shadow-xs`; a companion is no name.
        const owner = this.#owner(variable)
        if (
            !this.#defaults.has(variable) ||
            owner !== namespace ||
            scalar.name.value.includes('--')
        )
            return this.#none(
                'TX1266',
                `${variable} is not a default of your Tailwind theme${owner !== null && owner !== namespace && this.#defaults.has(variable) ? ` under ${namespace}: it is a ${owner} default` : ''}: t.native.${scalar.namespace.value}() takes an unprefixed default name, such as t.native.color("red-500").`,
                scalar.name.range,
                { ...fields, details: { variable } }
            )
        const certify = (key: string) => this.#context.natives.read(key)
        const uncertified = (key: string) =>
            this.#none(
                'TX1266',
                `Cannot certify installed native default ${key} and its dependencies: t.native.${scalar.namespace.value}("${scalar.name.value}") requires a stable default.`,
                scalar.name.range,
                { ...fields, details: { variable: key } }
            )
        const primary = certify(variable)
        if (primary === null) return uncertified(variable)
        const bindings = [primary]
        const companions = new Map<string, string>()
        if (leaf.kind === 'text')
            for (const [, suffix] of TEXT_COMPANIONS) {
                const key = `${variable}--${suffix}`
                if (!this.#defaults.has(key)) continue
                const companion = certify(key)
                if (companion === null) return uncertified(key)
                bindings.push(companion)
                companions.set(suffix, `var(${companion.alias})`)
            }
        return {
            css: `var(${primary.alias})`,
            companions,
            reads: [],
            keyframes: null,
            native: { namespace, name: scalar.name.value, bindings },
        }
    }

    #expression(
        leaf: ContractLeaf,
        scalar: ThemeScalar & { readonly kind: 'cssValue' }
    ): ResolvedValue | null {
        const fields = { namespace: leaf.namespace, tokenPath: leaf.path }
        if (scalar.quasis.some((quasi) => /[{};]/u.test(quasi)))
            return this.#none(
                'TX1261',
                `${tokenPath(leaf)}: tx.css.cssValue contains a declaration delimiter (; { }).`,
                scalar.range,
                fields
            )
        let css = scalar.quasis[0] ?? ''
        const reads: string[] = []
        for (const [index, reference] of scalar.refs.entries()) {
            if (reference.kind !== 'token' && reference.kind !== 'ref')
                return this.#none(
                    'TX1259',
                    `${tokenPath(leaf)}: tx.css.cssValue interpolates tokens only.`,
                    reference.range,
                    fields
                )
            const target = this.#target(reference)
            if (target === null) return null
            const read = this.#read(target)
            css += read.css + (scalar.quasis[index + 1] ?? '')
            reads.push(...read.reads)
        }
        const text = css.replaceAll(/\s+/gu, ' ').trim()
        const unsafe = unsafeText(text)
        if (unsafe !== null)
            return this.#none(
                'TX1261',
                `${tokenPath(leaf)}: tx.css.cssValue ${unsafe}.`,
                scalar.range,
                fields
            )
        return { css: text, companions: new Map(), reads, keyframes: null }
    }

    #structured(
        leaf: ContractLeaf,
        scalar: ThemeScalar,
        helper: 'shadow' | 'cubicBezier' | 'family',
        build: () => ResolvedValue | null
    ): ResolvedValue | null {
        if (acceptsStructured(leaf.kind, helper)) return build()
        const written =
            helper === 'family' ? '{ family: [...] }' : `tx.css.${helper}()`
        return this.#none(
            'TX1261',
            `${tokenPath(leaf)} does not take ${written}: its namespace ${leaf.namespace} holds ${leaf.kind} values.`,
            scalar.range,
            { namespace: leaf.namespace, tokenPath: leaf.path }
        )
    }

    /** Shadow layers or font families, joined by commas. */
    #layers(
        leaf: ContractLeaf,
        items: readonly { readonly value: string; readonly range: Range }[],
        range: Range
    ): ResolvedValue | null {
        const fields = { namespace: leaf.namespace, tokenPath: leaf.path }
        if (items.length === 0)
            return this.#none(
                'TX1261',
                `${tokenPath(leaf)}: the list is empty.`,
                range,
                fields
            )
        for (const item of items) {
            const unsafe = unsafeText(item.value)
            if (unsafe !== null)
                return this.#none(
                    'TX1261',
                    `${tokenPath(leaf)}: ${JSON.stringify(item.value)}: ${unsafe}.`,
                    item.range,
                    fields
                )
        }
        return plain(items.map((item) => item.value.trim()).join(', '))
    }

    #bezier(
        leaf: ContractLeaf,
        args: readonly number[],
        range: Range
    ): ResolvedValue | null {
        const fields = { namespace: leaf.namespace, tokenPath: leaf.path }
        if (args.length !== 4 || !args.every((value) => Number.isFinite(value)))
            return this.#none(
                'TX1261',
                `${tokenPath(leaf)}: tx.css.cubicBezier() takes four finite numbers.`,
                range,
                fields
            )
        const [x1, , x2] = args as [number, number, number, number]
        if (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1)
            return this.#none(
                'TX1261',
                `${tokenPath(leaf)}: cubic-bezier x coordinates are between 0 and 1.`,
                range,
                fields
            )
        return plain(`cubic-bezier(${args.join(', ')})`)
    }

    #animation(
        leaf: ContractLeaf,
        scalar: ThemeScalar & { readonly kind: 'animation' }
    ): ResolvedValue | null {
        const fields = { namespace: leaf.namespace, tokenPath: leaf.path }
        if (leaf.kind !== 'animation')
            return this.#none(
                'TX1261',
                `${tokenPath(leaf)} does not take tx.css.animation(): only an animation namespace holds resources.`,
                scalar.range,
                fields
            )
        const unsafe = unsafeText(scalar.value.value)
        if (unsafe !== null)
            return this.#none(
                'TX1262',
                `${tokenPath(leaf)}: the animation shorthand ${unsafe}.`,
                scalar.value.range,
                fields
            )
        if (scalar.keyframes.length === 0)
            return this.#none(
                'TX1262',
                `${tokenPath(leaf)}: tx.css.animation() needs at least one keyframe.`,
                scalar.range,
                fields
            )
        const steps: string[] = []
        for (const step of scalar.keyframes) {
            const rendered = this.#step(leaf, step)
            if (rendered === null) return null
            steps.push(rendered)
        }
        const shorthand = scalar.value.value.trim().split(/\s+/u)
        const name = keyframesName(
            themeVariable(leaf.namespace, leaf.name),
            JSON.stringify([shorthand, steps])
        )
        return {
            css: [name, ...shorthand.slice(1)].join(' '),
            companions: new Map(),
            reads: [],
            keyframes: [`@keyframes ${name} {`, ...steps, '}'].join('\n'),
        }
    }

    #step(leaf: ContractLeaf, step: KeyframeStep): string | null {
        const fields = { namespace: leaf.namespace, tokenPath: leaf.path }
        const selector = step.selector.value.trim()
        if (!KEYFRAME_SELECTOR.test(selector))
            return this.#none(
                'TX1262',
                `${tokenPath(leaf)}: ${JSON.stringify(selector)} is not a keyframe selector (from, to or a percentage).`,
                step.selector.range,
                fields
            )
        if (step.declarations.length === 0)
            return this.#none(
                'TX1262',
                `${tokenPath(leaf)}: keyframe ${selector} has no declarations.`,
                step.selector.range,
                fields
            )
        const lines = [`  ${selector} {`]
        for (const { property, value } of step.declarations) {
            if (!KEYFRAME_PROPERTY.test(property.value))
                return this.#none(
                    'TX1262',
                    `${tokenPath(leaf)}: ${JSON.stringify(property.value)} is not a CSS property.`,
                    property.range,
                    fields
                )
            const unsafe = unsafeText(value.value)
            if (unsafe !== null)
                return this.#none(
                    'TX1262',
                    `${tokenPath(leaf)}: keyframe ${selector} ${property.value}: ${unsafe}.`,
                    value.range,
                    fields
                )
            lines.push(`    ${property.value}: ${value.value.trim()};`)
        }
        lines.push('  }')
        return lines.join('\n')
    }

    /** `{ size, lineHeight, letterSpacing, fontWeight }` for a text size. */
    #text(leaf: ContractLeaf, values: ThemeValues): ResolvedValue | null {
        const fields = { namespace: leaf.namespace, tokenPath: leaf.path }
        if (leaf.kind !== 'text')
            return this.#none(
                'TX1261',
                `${tokenPath(leaf)} is one token: give it a value, not an object.`,
                values.range,
                fields
            )
        const parts = new Map(
            values.entries.map((entry) => [entry.name.value, entry])
        )
        const unknown = values.entries.find(
            (entry) =>
                entry.name.value !== 'size' &&
                !TEXT_COMPANIONS.some(([name]) => name === entry.name.value)
        )
        if (unknown !== undefined)
            return this.#none(
                'TX1261',
                `${tokenPath(leaf)}: a text value has size, lineHeight, letterSpacing and fontWeight, not ${unknown.name.value}.`,
                unknown.name.range,
                fields
            )
        const size = parts.get('size')
        if (size === undefined)
            return this.#none(
                'TX1261',
                `${tokenPath(leaf)}: a structured text value needs its size.`,
                values.range,
                fields
            )
        const css = this.#part(leaf, size.value, 'text')
        if (css === null) return null
        const companions = new Map<string, string>()
        for (const [name, suffix, kind] of TEXT_COMPANIONS) {
            const entry = parts.get(name)
            if (entry === undefined) continue
            const part = this.#part(leaf, entry.value, kind)
            if (part === null) return null
            companions.set(suffix, part)
        }
        return { css, companions, reads: [], keyframes: null }
    }

    #part(
        leaf: ContractLeaf,
        value: ThemeValues['entries'][number]['value'],
        kind: ContractLeaf['kind']
    ): string | null {
        const fields = { namespace: leaf.namespace, tokenPath: leaf.path }
        if (value.kind !== 'literal')
            return this.#none(
                'TX1261',
                `${tokenPath(leaf)}: each part of a text value is a literal.`,
                value.range,
                fields
            )
        const problem = literalProblem(kind, value.value)
        return problem === null
            ? String(value.value).trim()
            : this.#none(
                  'TX1261',
                  `${tokenPath(leaf)}: ${problem}.`,
                  value.range,
                  fields
              )
    }

    #none(
        code: TxErrorCode,
        message: string,
        range: Range,
        fields: TxDiagnosticFields = {}
    ): null {
        this.#problems.push({ code, message, range, fields })
        return null
    }
}

/**
 * A read of a build-static or resource token, left as a placeholder until the whole family is resolved: a runtime
 * token reads it as `var()` of its theme variable, a build-static one has its value substituted (`resolveStaticReads`),
 * because a media query cannot read `var()`.
 */
const STATIC_MARK = '\u0000'
const staticRead = (variable: string): string =>
    `${STATIC_MARK}${variable}${STATIC_MARK}`

/** Replaces each placeholder of `css` with what `replace` gives for its theme variable. */
export function resolveStaticReads(
    css: string,
    replace: (variable: string) => string
): string {
    return css.replaceAll(
        new RegExp(`${STATIC_MARK}(--[^${STATIC_MARK}]+)${STATIC_MARK}`, 'gu'),
        (_, variable: string) => replace(variable)
    )
}

const plain = (css: string): ResolvedValue => ({
    css,
    companions: new Map(),
    reads: [],
    keyframes: null,
})

/** `color.palette.brand.500`: how messages name a leaf. */
export const tokenPath = (leaf: ContractLeaf): string =>
    [leaf.group, ...leaf.path].join('.')
