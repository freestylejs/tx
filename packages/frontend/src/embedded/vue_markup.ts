import { topLevelWord } from './expression_lexer.ts'
import type { GuardRegion, TemplateScope } from './format.ts'
import {
    closingBrace,
    htmlCommentEnd,
    htmlTagAt,
    type MarkupTag,
    type TagMatch,
    type TextRegion,
} from './markup_scanner.ts'

interface VueMarkup {
    readonly scripts: readonly TagMatch[]
    readonly guards: readonly GuardRegion[]
}

interface Element {
    readonly name: string
    readonly template: boolean
    readonly literal: boolean
    readonly scope: TemplateScope | undefined
}

const VOID = new Set([
    'area',
    'base',
    'br',
    'col',
    'embed',
    'hr',
    'img',
    'input',
    'link',
    'meta',
    'param',
    'source',
    'track',
    'wbr',
])
const ATTRIBUTE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/gu
const DIRECTIVE = /^(?:v-[\w-]+|[:@#])/u

/** One pass over SFC markup: raw blocks, template elements, comments, attributes and real interpolations. */
export function vueMarkup(text: string): VueMarkup {
    const scripts: TagMatch[] = []
    const guards: GuardRegion[] = []
    const stack: Element[] = []
    let at = 0
    while (at < text.length) {
        const comment = htmlCommentEnd(text, at)
        if (comment !== null) {
            at = comment
            continue
        }
        const parent = stack.at(-1)
        if (parent?.template && !parent.literal && text.startsWith('{{', at)) {
            const end = closingBrace(text, at + 1)
            if (end !== null && text[end + 1] === '}') {
                guards.push({ start: at + 2, end, scope: parent.scope })
                at = end + 2
                continue
            }
        }
        const tag = text[at] === '<' ? htmlTagAt(text, at) : null
        if (!tag) {
            at++
            continue
        }
        at = tag.whole.end
        if (tag.closing) {
            const open = stack.findLastIndex(
                (element) => element.name === tag.name
            )
            if (open >= 0) stack.length = open
            continue
        }
        if (tag.selfClosing || VOID.has(tag.name)) {
            if (parent?.template && !parent.literal)
                directiveExpressions(text, tag, guards, parent.scope)
            continue
        }
        if (tag.name === 'script' || tag.name === 'style') {
            const close = new RegExp(`<\\/${tag.name}\\s*>`, 'giu')
            close.lastIndex = at
            const end = close.exec(text)
            if (!end) break
            if (!parent && tag.name === 'script')
                scripts.push({
                    whole: {
                        start: tag.whole.start,
                        end: end.index + end[0].length,
                    },
                    body: { start: at, end: end.index },
                    attributes: text.slice(
                        tag.attributes.start,
                        tag.attributes.end
                    ),
                })
            at = end.index + end[0].length
            continue
        }
        const template = parent?.template ?? tag.name === 'template'
        const inherited = parent?.scope
        const directives =
            template && !parent?.literal
                ? directiveExpressions(text, tag, guards, inherited)
                : { literal: Boolean(parent?.literal), scope: inherited }
        stack.push({ name: tag.name, template, ...directives })
    }
    return { scripts, guards }
}

interface Directive {
    readonly name: string
    readonly argument: TextRegion | undefined
    readonly value: TextRegion | undefined
}

/** Attribute tokens, never matches in an ordinary attribute value. */
function directivesOf(text: string, tag: MarkupTag): Directive[] {
    const attributes = text.slice(tag.attributes.start, tag.attributes.end)
    const directives: Directive[] = []
    for (const token of attributes.matchAll(ATTRIBUTE)) {
        const name = token[1]
        if (!name || !DIRECTIVE.test(name)) continue
        const argument = /\[(.*)\]/u.exec(name)
        const start = argument
            ? tag.attributes.start + token.index + argument.index + 1
            : 0
        const value = token[2] ?? token[3] ?? token[4]
        const end =
            tag.attributes.start +
            token.index +
            token[0].length -
            (token[4] === undefined ? 1 : 0)
        directives.push({
            name,
            argument: argument
                ? { start, end: start + argument[0].length - 2 }
                : undefined,
            value:
                value === undefined
                    ? undefined
                    : { start: end - value.length, end },
        })
    }
    return directives
}

const ITERATION = new Set(['in', 'of'])

/**
 * Vue evaluates v-if and the iterable outside the iteration's parameters, the
 * element's other directives inside them, and slot children inside slot parameters.
 * Directive order in the HTML is immaterial.
 */
function directiveExpressions(
    text: string,
    tag: MarkupTag,
    guards: GuardRegion[],
    parent: TemplateScope | undefined
): { literal: boolean; scope: TemplateScope | undefined } {
    const directives = directivesOf(text, tag)
    if (directives.some((item) => item.name === 'v-pre'))
        return { literal: true, scope: parent }

    let iteration = parent
    const loop = directives.find((item) => item.name === 'v-for')?.value
    if (loop) {
        const separator = topLevelWord(text, loop, ITERATION)
        if (separator) {
            const parameters = { start: loop.start, end: separator.start }
            iteration = { parent, parameters: [parameters] }
            guards.push({ ...parameters, scope: iteration, kind: 'parameters' })
            guards.push({ start: separator.end, end: loop.end, scope: parent })
        } else guards.push({ ...loop, scope: parent })
    }

    let children = iteration
    for (const directive of directives) {
        const { name, argument, value } = directive
        if (name === 'v-for') continue
        const scope =
            name === 'v-if' || name === 'v-else-if' ? parent : iteration
        if (argument) guards.push({ ...argument, scope })
        if (!value) continue
        if (
            name === 'v-slot' ||
            name.startsWith('v-slot:') ||
            name.startsWith('#')
        ) {
            children = { parent: scope, parameters: [value] }
            guards.push({ ...value, scope: children, kind: 'parameters' })
        } else guards.push({ ...value, scope })
    }
    return { literal: false, scope: children }
}
