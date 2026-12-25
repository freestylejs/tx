import { compareUtf8, type ThemeMode } from '@tailwind-x/model'
import type { Assignment } from './families.ts'
import { backingVariable, themeVariable } from './names.ts'
import type { NativeBinding } from './native_defaults.ts'
import type { ResolvedValue } from './scalars.ts'
import { TEXT_COMPANIONS } from './value_kinds.ts'

/** A complete Theme Family's assignments, in its contract's leaf order. */
export interface ProjectedFamily {
    readonly assignments: readonly Assignment[]
}

/** A Theme Override: its id and the runtime tokens it sets. */
export interface ProjectedOverride {
    readonly id: string
    readonly assignments: readonly Assignment[]
}

export interface ProjectionText {
    readonly tailwind: string
    readonly values: string
}

interface Declaration {
    readonly property: string
    readonly value: string
}

interface Rule {
    /** The selector, or an `@media` prelude and then the selector. */
    readonly preludes: readonly string[]
    readonly declarations: readonly Declaration[]
}

/** One mode's backing declarations: shared values, then each mode's own. */
interface Modes {
    readonly shared: Declaration[]
    readonly light: Declaration[]
    readonly dark: Declaration[]
}

const ATTRIBUTE = 'data-tx-mode'
const MODE: Readonly<Record<ThemeMode, string>> = {
    light: `[${ATTRIBUTE}="light"]`,
    dark: `[${ATTRIBUTE}="dark"]`,
    system: `[${ATTRIBUTE}="system"]`,
}
const DARK_MEDIA = '@media (prefers-color-scheme: dark)'

/** An element matching `selector`, or inside one. */
const within = (selector: string): string => `${selector}, ${selector} *`

const scheme = (value: string): Declaration => ({
    property: 'color-scheme',
    value,
})

/**
 * The text of an entry's theme projection (tokens-and-themes guide "Generated projection", "Theme
 * application"). The `tailwind` half is what Tailwind's knowledge reads: the value-free `@theme inline` bridges, the
 * build-static and resource `@theme` values, the dark variant and the keyframes. The `values` half sets the backing
 * variables: the root default on `:root` with its mode's selector, the other modes, the `system` branch and each
 * override's rules. Every mode rule has specificity (0,1,0); later rules win by order.
 */
export class ProjectionWriter {
    readonly #scope: string
    readonly #defaultMode: ThemeMode
    readonly #defaults: ReadonlySet<string>

    constructor(
        scope: string,
        defaultMode: ThemeMode,
        defaults: readonly string[]
    ) {
        this.#scope = scope
        this.#defaultMode = defaultMode
        this.#defaults = new Set(defaults)
    }

    write(
        families: readonly ProjectedFamily[],
        overrides: readonly ProjectedOverride[]
    ): ProjectionText {
        const bridge: string[] = []
        const statics: string[] = []
        const keyframes: string[] = []
        const modes = emptyModes()
        const schema = new CompanionSchema(
            [...families, ...overrides],
            this.#defaults
        )
        const natives = new Map<string, string>()
        const collectNative = (binding: NativeBinding): void => {
            if (natives.has(binding.alias)) return
            natives.set(binding.alias, binding.css)
            for (const dependency of binding.dependencies)
                collectNative(dependency)
        }
        for (const { assignments } of [...families, ...overrides])
            for (const { values } of assignments)
                for (const value of values)
                    for (const binding of value.native?.bindings ?? [])
                        collectNative(binding)
        for (const family of families)
            for (const assignment of family.assignments) {
                const leaf = assignment.leaf
                const variable = themeVariable(leaf.namespace, leaf.name)
                if (leaf.exposure !== 'runtime') {
                    const value = assignment.values[0]
                    statics.push(line(variable, value.css))
                    if (value.keyframes !== null)
                        keyframes.push(value.keyframes)
                    continue
                }
                const backing = this.#backing(assignment)
                bridge.push(line(variable, `var(${backing})`))
                for (const suffix of schema.of(assignment))
                    bridge.push(
                        line(
                            `${variable}--${suffix}`,
                            `var(${backing}-${suffix})`
                        )
                    )
                this.#collect(assignment, modes, schema)
            }
        const sections = [
            '/* tailwind-x generated theme projection; do not edit */',
        ]
        if (bridge.length > 0)
            sections.push(['@theme inline {', ...bridge, '}'].join('\n'))
        if (statics.length > 0)
            sections.push(['@theme {', ...statics, '}'].join('\n'))
        sections.push(this.#darkVariant(), ...keyframes)
        const rules = [
            ...(natives.size === 0
                ? []
                : [
                      {
                          preludes: [':root'],
                          declarations: [...natives]
                              .sort(([left], [right]) =>
                                  compareUtf8(left, right)
                              )
                              .map(([property, value]) => ({
                                  property,
                                  value,
                              })),
                      },
                  ]),
            ...this.#modeRules(modes, overrides.length > 0),
            ...[...overrides]
                .sort((left, right) => compareUtf8(left.id, right.id))
                .flatMap((override) => this.#overrideRules(override, schema)),
        ]
        return {
            tailwind: `${sections.join('\n\n')}\n`,
            values: `${rules.map(render).join('\n\n')}\n`,
        }
    }

    #backing(assignment: Assignment): string {
        return backingVariable(
            this.#scope,
            assignment.leaf.namespace,
            assignment.leaf.name
        )
    }

    /** A runtime assignment's backing declarations, shared or per mode. */
    #collect(
        assignment: Assignment,
        modes: Modes,
        schema: CompanionSchema
    ): void {
        const backing = this.#backing(assignment)
        const companions = schema.of(assignment)
        const [first, second] = assignment.values
        if (second === undefined) {
            modes.shared.push(
                ...backingDeclarations(backing, first, companions)
            )
            return
        }
        modes.light.push(...backingDeclarations(backing, first, companions))
        modes.dark.push(...backingDeclarations(backing, second, companions))
    }

    /**
     * The `dark:` variant: an element whose mode, by the nearest `data-tx-mode` or else the root default, is `dark`, or
     * `system` under a dark preference. It is exact for one island level: an element of another mode inside a mode
     * element is excluded from the outer branch.
     */
    #darkVariant(): string {
        const islands = (outer: string, inner: readonly string[]) =>
            inner.map((selector) => within(`${outer} ${selector}`)).join(', ')
        const unmoded = `&:not(:where(${within(`[${ATTRIBUTE}]`)})) { @slot; }`
        return [
            '@custom-variant dark {',
            `  &:where(${within(MODE.dark)}):not(:where(${islands(MODE.dark, [MODE.light, MODE.system])})) { @slot; }`,
            `  ${DARK_MEDIA} {`,
            `    &:where(${within(MODE.system)}):not(:where(${islands(MODE.system, [MODE.light, MODE.dark])})) { @slot; }`,
            ...(this.#defaultMode === 'system' ? [`    ${unmoded}`] : []),
            '  }',
            ...(this.#defaultMode === 'dark' ? [`  ${unmoded}`] : []),
            '}',
        ].join('\n')
    }

    /**
     * The root default's rule is the `:root` rule shared with its mode's selector (an element carries one mode); each
     * other mode re-declares the shared values, so a shared value that reads a moded token resolves where it is
     * declared. An empty rule is not written. With `toggles` (the entry has overrides) every mode rule also sets the
     * mode's two inherited toggles, so an element's nearest mode element (or the root default) tells its mode.
     */
    #modeRules(modes: Modes, toggles: boolean): Rule[] {
        const rules: Rule[] = []
        const mode = this.#defaultMode
        const set = (own: ThemeMode, declarations: readonly Declaration[]) =>
            toggles ? [...declarations, ...this.#toggles(own)] : declarations
        const moded = (
            value: string,
            own: 'light' | 'dark',
            values: readonly Declaration[]
        ) => set(own, [scheme(value), ...modes.shared, ...values])
        const root = `:root, ${MODE[mode]}`
        rules.push({
            preludes: [root],
            declarations: moded(
                mode === 'system' ? 'light dark' : mode,
                mode === 'dark' ? 'dark' : 'light',
                mode === 'dark' ? modes.dark : modes.light
            ),
        })
        if (mode === 'system')
            add(rules, [DARK_MEDIA, root], set('dark', modes.dark))
        if (mode !== 'light')
            rules.push({
                preludes: [MODE.light],
                declarations: moded('light', 'light', modes.light),
            })
        if (mode !== 'dark')
            rules.push({
                preludes: [MODE.dark],
                declarations: moded('dark', 'dark', modes.dark),
            })
        if (mode !== 'system') {
            rules.push({
                preludes: [MODE.system],
                declarations: moded('light dark', 'light', modes.light),
            })
            add(rules, [DARK_MEDIA, MODE.system], set('dark', modes.dark))
        }
        return rules
    }

    /** A mode's toggles: its own on (an empty value), the other's off (`initial`, the guaranteed-invalid value). */
    #toggles(mode: ThemeMode): Declaration[] {
        const dark = mode === 'dark'
        return [
            { property: this.#toggle('light'), value: dark ? 'initial' : '' },
            { property: this.#toggle('dark'), value: dark ? '' : 'initial' },
        ]
    }

    #toggle(mode: 'light' | 'dark'): string {
        return `--tx-${this.#scope}--${mode}`
    }

    /**
     * An override's rule, on its marker: its shared values, and each moded value through its two branches,
     * `--b--light: var(<light toggle>) <light value>` and `--b--dark: var(<dark toggle>) <dark value>`, then
     * `--b: var(--b--dark, var(--b--light))`. The toggles the marker inherits from its nearest mode element (or that
     * element itself, or the root default) leave one branch valid, so the override takes the mode of its element at
     * any nesting, without `@scope`. A value one mode lacks is unset in that mode.
     */
    #overrideRules(
        override: ProjectedOverride,
        schema: CompanionSchema
    ): Rule[] {
        const modes = emptyModes()
        for (const assignment of override.assignments)
            this.#collect(assignment, modes, schema)
        const marker = `[data-tx-theme-override=${JSON.stringify(override.id)}]`
        const branches = new Map<string, { light?: string; dark?: string }>()
        for (const [mode, declarations] of [
            ['light', modes.light],
            ['dark', modes.dark],
        ] as const)
            for (const { property, value } of declarations)
                branches.set(property, {
                    ...branches.get(property),
                    [mode]: value,
                })
        const moded: Declaration[] = []
        for (const [property, values] of branches) {
            for (const mode of ['light', 'dark'] as const) {
                const value = values[mode]
                moded.push({
                    property: `${property}--${mode}`,
                    // A missing companion is guaranteed-invalid even in its active mode.
                    value:
                        value === undefined || value === 'initial'
                            ? 'initial'
                            : `var(${this.#toggle(mode)}) ${value}`,
                })
            }
            moded.push({
                property,
                value: `var(${property}--dark, var(${property}--light))`,
            })
        }
        const rules: Rule[] = []
        add(rules, [marker], [...modes.shared, ...moded])
        return rules
    }
}

function emptyModes(): Modes {
    return { shared: [], light: [], dark: [] }
}

function add(
    rules: Rule[],
    preludes: readonly string[],
    declarations: readonly Declaration[]
): void {
    if (declarations.length > 0) rules.push({ preludes, declarations })
}

/** A value's backing declaration and its text companions (`--tx-app-text-hero-line-height`). */
function backingDeclarations(
    backing: string,
    value: ResolvedValue,
    companions: readonly string[]
): Declaration[] {
    return [
        { property: backing, value: value.css },
        ...companions.map((suffix) => ({
            property: `${backing}-${suffix}`,
            value: value.companions.get(suffix) ?? 'initial',
        })),
    ]
}

/** One slot vector for a token, shared by its bridge and every assignment.
 * Include installed companions when a public text default is replaced, too.
 */
class CompanionSchema {
    readonly #slots = new Map<string, readonly string[]>()

    constructor(
        groups: readonly ProjectedFamily[],
        defaults: ReadonlySet<string>
    ) {
        const slots = new Map<string, Set<string>>()
        for (const { assignments } of groups)
            for (const { leaf, values } of assignments) {
                if (leaf.exposure !== 'runtime') continue
                const variable = themeVariable(leaf.namespace, leaf.name)
                let suffixes = slots.get(variable)
                if (suffixes === undefined) {
                    suffixes = new Set()
                    slots.set(variable, suffixes)
                }
                if (leaf.kind === 'text')
                    for (const [, suffix] of TEXT_COMPANIONS)
                        if (defaults.has(`${variable}--${suffix}`))
                            suffixes.add(suffix)
                for (const value of values)
                    for (const suffix of value.companions.keys())
                        suffixes.add(suffix)
            }
        for (const [variable, suffixes] of slots)
            this.#slots.set(variable, [...suffixes].sort(compareUtf8))
    }

    of({ leaf }: Assignment): readonly string[] {
        return this.#slots.get(themeVariable(leaf.namespace, leaf.name)) ?? []
    }
}

const line = (property: string, value: string, indent = '  ') =>
    `${indent}${property}: ${value};`

function render(rule: Rule): string {
    if (rule.preludes.length === 1)
        return [
            `${rule.preludes[0]} {`,
            ...rule.declarations.map((item) => line(item.property, item.value)),
            '}',
        ].join('\n')
    return [
        `${rule.preludes[0]} {`,
        `  ${rule.preludes[1]} {`,
        ...rule.declarations.map((item) =>
            line(item.property, item.value, '    ')
        ),
        '  }',
        '}',
    ].join('\n')
}
