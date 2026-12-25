import { compareUtf8, type TxDiagnostic } from '@tailwind-x/model'
import type { PackageSource } from '@tailwind-x/session'
import type { ChildNode, Rule } from 'postcss'
import { type CssParse, postcssParse } from './css_parse.ts'

/** What the check needs of a packaged entry (`PackageSource`). */
export type UnshippedInput = Pick<
    PackageSource,
    'entryId' | 'cssCandidates' | 'css'
> & {
    readonly modules: readonly { readonly candidates: readonly string[] }[]
}

/** Those of `names` that the entry's Tailwind gives CSS. */
export type Emitted = (names: readonly string[]) => Promise<ReadonlySet<string>>

/**
 * TX1908: the classes an entry's CSS gets from its `cssCandidates` and its `@source inline()` that no packaged module
 * applies. No target ships them, so the check is the entry's, once, whatever targets a run writes.
 */
export class UnshippedClasses {
    readonly #parse: () => Promise<CssParse>

    constructor(parse: () => Promise<CssParse> = postcssParse) {
        this.#parse = parse
    }

    async of(input: UnshippedInput, emitted: Emitted): Promise<TxDiagnostic[]> {
        const used = new Set(
            input.modules.flatMap((module) => module.candidates)
        )
        const listed = new Set([
            ...input.cssCandidates,
            ...(await this.#inlineSources(input, emitted)),
        ])
        const unshipped = [...listed]
            .filter((name) => !used.has(name))
            .sort(compareUtf8)
        if (unshipped.length === 0) return []
        return [
            {
                code: 'TX1908',
                message: `entry ${input.entryId} lists classes no packaged module uses; the package does not ship them: ${unshipped.join(' ')}`,
                entryId: input.entryId,
                details: { classes: unshipped },
                suggestedResolution:
                    'Write them in a module of the package (a class string or a tx style); cssCandidates and @source inline() apply to the application that builds this CSS entry.',
            },
        ]
    }

    /**
     * The classes Tailwind itself takes from the entry's `@source inline()`, with every brace and range expanded and
     * every `not inline()` applied: each rule the entry built with them has and the entry without them has not is the
     * rule of one of them. A rule whose selector holds one class Tailwind gives CSS is that class's; where it holds
     * several (`[&_.italic]:m-1`), a class is one of them when the entry built for it too is the same CSS.
     */
    async #inlineSources(
        input: UnshippedInput,
        emitted: Emitted
    ): Promise<Set<string>> {
        const without = await input.css([])
        const inline = await input.css([], { inline: true })
        const found = new Set<string>()
        if (inline === without) return found
        const parse = await this.#parse()
        const rules = addedRules(parse(without).nodes, parse(inline).nodes).map(
            (rule) => classesOf(rule.selector)
        )
        const classes = await emitted([...new Set(rules.flat())])
        const unsure = new Set<string>()
        for (const rule of rules) {
            const own = new Set(rule.filter((name) => classes.has(name)))
            for (const name of own) (own.size === 1 ? found : unsure).add(name)
        }
        for (const name of unsure)
            if (
                !found.has(name) &&
                (await input.css([name], { inline: true })) === inline
            )
                found.add(name)
        return found
    }
}

/** The rules of `after` that `before` has not (or has fewer of), by their text and the at-rules around them. */
function addedRules(
    before: readonly ChildNode[],
    after: readonly ChildNode[]
): Rule[] {
    const counts = new Map<string, number>()
    for (const { key } of rulesOf(before, ''))
        counts.set(key, (counts.get(key) ?? 0) + 1)
    return rulesOf(after, '').flatMap(({ key, rule }) => {
        const count = counts.get(key) ?? 0
        counts.set(key, count - 1)
        return count > 0 ? [] : [rule]
    })
}

/** Every rule that is in no other rule. */
function rulesOf(
    nodes: readonly ChildNode[],
    around: string
): { readonly key: string; readonly rule: Rule }[] {
    return nodes.flatMap((node) => {
        if (node.type === 'rule')
            return [{ key: `${around}\n${node.toString()}`, rule: node }]
        return node.type === 'atrule'
            ? rulesOf(
                  node.nodes ?? [],
                  `${around}\n@${node.name} ${node.params}`
              )
            : []
    })
}

/** A class in a selector: a name, or an escape of any character. */
const CLASS = /\.((?:[\w-]|[^\0-\x7f]|\\[0-9a-f]{1,6}\s?|\\[^0-9a-f\n])+)/giu

/** Every class a selector names. */
const classesOf = (selector: string): string[] =>
    [...selector.matchAll(CLASS)].map(([, name]) => unescaped(name ?? ''))

/** A CSS identifier's own text. */
const unescaped = (identifier: string): string =>
    identifier.replace(
        /\\(?:([0-9a-f]{1,6})\s?|([^0-9a-f\n]))/giu,
        (_all, hex: string | undefined, character: string | undefined) =>
            hex === undefined ? (character ?? '') : characterOf(hex)
    )

/** The character of an escape's hexadecimal code point; U+FFFD for one Unicode has not. */
function characterOf(hex: string): string {
    const code = Number.parseInt(hex, 16)
    return code > 0x10ffff ? '\ufffd' : String.fromCodePoint(code)
}
