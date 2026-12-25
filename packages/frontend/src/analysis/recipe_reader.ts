/**
 * `tx.recipe({...})` and `tx.slotRecipe({...})` configurations (styling guide "Recipes and slots") as `RecipeConfig`:
 * the configuration is an object literal of `base`, `variants`, `defaultVariants`, `compoundVariants` and, for a slot
 * recipe, `slots`. Axis, choice and slot names are static; defaults and compound `when` values are literals. Every
 * style is a value the compiler resolves (a declared handle, an inline `tx.style({...})`): a plain object in its place
 * is TX1006 here, and only a choice may be written `{}`. Whether a value is a style, and whether a selection names a
 * declared axis and choice, the compiler decides.
 */
import { child, children, field, type AstNode } from '../ast.ts'
import type { AnalysisDiagnostics } from './diagnostics.ts'
import type {
    ClassLiteral,
    RecipeAxis,
    RecipeChoice,
    RecipeCompound,
    RecipeConfig,
    RecipeSelection,
    RecipeStyle,
} from './module_analysis.ts'
import { rangeOf, staticKey, staticString, unwrap } from './syntax.ts'
import type { ValueReader } from './value_reader.ts'

type Kind = 'recipe' | 'slotRecipe'

const FIELDS: Readonly<Record<Kind, readonly string[]>> = {
    recipe: ['base', 'variants', 'defaultVariants', 'compoundVariants'],
    slotRecipe: [
        'slots',
        'base',
        'variants',
        'defaultVariants',
        'compoundVariants',
    ],
}

/** A static property of an object literal: its name as written and its value. */
interface Field {
    readonly name: ClassLiteral
    readonly value: AstNode
}

export class RecipeReader {
    readonly #values: ValueReader
    readonly #diagnostics: AnalysisDiagnostics

    constructor(values: ValueReader, diagnostics: AnalysisDiagnostics) {
        this.#values = values
        this.#diagnostics = diagnostics
    }

    read(call: AstNode, kind: Kind): RecipeConfig | null {
        const args = children(call, 'arguments')
        const config = args.length === 1 ? unwrap(args[0]) : undefined
        if (config?.type !== 'ObjectExpression') {
            this.#diagnostics.report(
                'TX1001',
                rangeOf(call),
                `tx.${kind}() takes one configuration object written in place`,
                {
                    suggestedResolution: `Write tx.${kind}({ base, variants, defaultVariants, compoundVariants }).`,
                }
            )
            return null
        }
        const fields = this.#fields(config, `tx.${kind}()`)
        if (fields === null) return null
        const byName = new Map<string, AstNode>()
        for (const entry of fields) {
            if (FIELDS[kind].includes(entry.name.value)) {
                byName.set(entry.name.value, entry.value)
                continue
            }
            this.#diagnostics.report(
                'TX1001',
                entry.name.range,
                `tx.${kind}() has no option ${entry.name.value}: it takes ${FIELDS[kind].join(', ')}`
            )
        }
        const slots =
            kind === 'slotRecipe'
                ? this.#slots(byName.get('slots'), call)
                : null
        if (kind === 'slotRecipe' && slots === null) return null
        const part = (node: AstNode | undefined, empty: boolean) =>
            node === undefined ? [] : this.#part(node, slots, empty)
        return {
            slots,
            base: part(byName.get('base'), false),
            axes: this.#axes(byName.get('variants'), slots),
            defaults: this.#selections(
                byName.get('defaultVariants'),
                'defaultVariants'
            ),
            compounds: this.#compounds(byName.get('compoundVariants'), slots),
        }
    }

    /** The static fields of an object literal; a spread or a computed name is TX1004 and gives `null`. */
    #fields(object: AstNode, owner: string): Field[] | null {
        const fields: Field[] = []
        let readable = true
        for (const property of children(object, 'properties')) {
            const name =
                property.type === 'SpreadElement'
                    ? undefined
                    : staticKey(property)
            const key = child(property, 'key')
            const value = child(property, 'value')
            if (name === undefined || !key || !value) {
                this.#diagnostics.report(
                    'TX1004',
                    rangeOf(property),
                    `${owner} names each entry statically: no spread or computed name`
                )
                readable = false
                continue
            }
            const quoted = key.type === 'Literal'
            fields.push({
                name: {
                    value: name,
                    range: quoted ? [key.start + 1, key.end - 1] : rangeOf(key),
                },
                value,
            })
        }
        return readable ? fields : null
    }

    #slots(
        node: AstNode | undefined,
        call: AstNode
    ): readonly ClassLiteral[] | null {
        const list = node ? unwrap(node) : undefined
        const slots =
            list?.type === 'ArrayExpression'
                ? children(list, 'elements').map((element) => {
                      const item = unwrap(element)
                      return item ? staticString(item) : undefined
                  })
                : undefined
        if (
            slots &&
            slots.length > 0 &&
            slots.every((slot) => slot !== undefined)
        )
            return slots as ClassLiteral[]
        this.#diagnostics.report(
            'TX1001',
            node ? rangeOf(node) : rangeOf(call),
            'tx.slotRecipe() takes slots: a non-empty array of string literals',
            { suggestedResolution: 'Write slots: ["root", "title"].' }
        )
        return null
    }

    /**
     * A part's styles: one style for a plain recipe, a `{ slot: style }` object for a slot recipe. `{}` is no style
     * where `empty` allows it (a choice); a plain object anywhere else is TX1006.
     */
    #part(
        input: AstNode,
        slots: readonly ClassLiteral[] | null,
        empty: boolean
    ): RecipeStyle[] {
        const node = unwrap(input) ?? input
        const bare =
            node.type === 'ObjectExpression' &&
            children(node, 'properties').length === 0
        if (bare) {
            if (!empty)
                this.#diagnostics.report(
                    'TX1006',
                    rangeOf(node),
                    'Only a choice may be written {}: here a recipe takes a style',
                    {
                        suggestedResolution:
                            'Leave the option out, or write tx.style({...}).',
                    }
                )
            return []
        }
        if (slots === null) return this.#style(node, null)
        if (node.type !== 'ObjectExpression') {
            this.#diagnostics.report(
                'TX1006',
                rangeOf(node),
                'A slot recipe takes a style per slot: { root: tx.style({...}) }',
                { suggestedResolution: 'Write an object whose keys are slots.' }
            )
            return []
        }
        const styles: RecipeStyle[] = []
        for (const entry of this.#fields(node, 'A slot recipe part') ?? []) {
            if (!slots.some((slot) => slot.value === entry.name.value)) {
                this.#diagnostics.report(
                    'TX1006',
                    entry.name.range,
                    `${entry.name.value} is not a slot: the slots are ${slots.map((slot) => slot.value).join(', ')}`
                )
                continue
            }
            styles.push(
                ...this.#style(unwrap(entry.value) ?? entry.value, entry.name)
            )
        }
        return styles
    }

    /** One style; a plain object in its place is TX1006 (wrap it in `tx.style`). */
    #style(node: AstNode, slot: ClassLiteral | null): RecipeStyle[] {
        if (node.type === 'ObjectExpression') {
            this.#diagnostics.report(
                'TX1006',
                rangeOf(node),
                'A recipe takes styles, not plain objects: wrap it in tx.style({...})',
                {
                    suggestedResolution:
                        'Write tx.style({ color: "text-white" }) in place of { color: "text-white" }.',
                }
            )
            return []
        }
        return [{ slot, value: this.#values.read(node) }]
    }

    #axes(
        node: AstNode | undefined,
        slots: readonly ClassLiteral[] | null
    ): RecipeAxis[] {
        const object = this.#object(
            node,
            'variants',
            'variants: { tone: { primary: style } }'
        )
        if (object === null) return []
        const axes: RecipeAxis[] = []
        for (const axis of this.#fields(object, 'variants') ?? []) {
            const choices = this.#object(
                axis.value,
                axis.name.value,
                `${axis.name.value}: { name: style }`
            )
            if (choices === null) continue
            axes.push({
                name: axis.name,
                choices: (this.#fields(choices, axis.name.value) ?? []).map(
                    (choice): RecipeChoice => ({
                        name: choice.name,
                        styles: this.#part(choice.value, slots, true),
                    })
                ),
            })
        }
        return axes
    }

    #selections(node: AstNode | undefined, owner: string): RecipeSelection[] {
        const object = this.#object(
            node,
            owner,
            `${owner}: { tone: "primary" }`
        )
        if (object === null) return []
        const selections: RecipeSelection[] = []
        for (const entry of this.#fields(object, owner) ?? []) {
            const value = unwrap(entry.value) ?? entry.value
            const literal = field(value, 'value')
            if (
                value.type === 'Literal' &&
                (typeof literal === 'string' ||
                    typeof literal === 'number' ||
                    typeof literal === 'boolean')
            ) {
                selections.push({
                    axis: entry.name,
                    value: literal,
                    range: rangeOf(value),
                })
                continue
            }
            this.#diagnostics.report(
                'TX1001',
                rangeOf(value),
                `${owner} selects a choice with a literal: a string, or a boolean for a true/false choice`
            )
        }
        return selections
    }

    #compounds(
        node: AstNode | undefined,
        slots: readonly ClassLiteral[] | null
    ): RecipeCompound[] {
        if (node === undefined) return []
        const list = unwrap(node)
        if (list?.type !== 'ArrayExpression') {
            this.#diagnostics.report(
                'TX1001',
                rangeOf(node),
                'compoundVariants is an array of { when, use } written in place'
            )
            return []
        }
        const compounds: RecipeCompound[] = []
        for (const element of children(list, 'elements')) {
            const item = unwrap(element)
            const fields =
                item?.type === 'ObjectExpression'
                    ? this.#fields(item, 'A compound')
                    : null
            if (!item || fields === null) {
                if (item)
                    this.#diagnostics.report(
                        'TX1001',
                        rangeOf(item),
                        'A compound is { when, use } written in place'
                    )
                continue
            }
            const when = fields.find((entry) => entry.name.value === 'when')
            const use = fields.find((entry) => entry.name.value === 'use')
            for (const extra of fields)
                if (extra !== when && extra !== use)
                    this.#diagnostics.report(
                        'TX1001',
                        extra.name.range,
                        `A compound has when and use, not ${extra.name.value}`
                    )
            if (!when || !use) {
                this.#diagnostics.report(
                    'TX1001',
                    rangeOf(item),
                    'A compound needs when and use'
                )
                continue
            }
            compounds.push({
                when: this.#selections(when.value, 'when'),
                styles: this.#part(use.value, slots, false),
                range: rangeOf(item),
            })
        }
        return compounds
    }

    /** An option's object literal, or `null` (absent, or reported). */
    #object(
        node: AstNode | undefined,
        owner: string,
        shape: string
    ): AstNode | null {
        if (node === undefined) return null
        const object = unwrap(node)
        if (object?.type === 'ObjectExpression') return object
        this.#diagnostics.report(
            'TX1001',
            rangeOf(node),
            `${owner} is an object written in place: ${shape}`
        )
        return null
    }
}
