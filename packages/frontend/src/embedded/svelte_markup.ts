import { topLevelPunctuation, topLevelWord } from './expression_lexer.ts'
import type { GuardRegion, TemplateScope } from './format.ts'
import {
    braceExpressions,
    executableScript,
    type MarkupTag,
    type TagMatch,
    type TextRegion,
} from './markup_scanner.ts'

const AS = new Set(['as'])
const AWAIT_BRANCH = new Set(['then', 'catch'])
const VOID = new Set([
    'area',
    'base',
    'br',
    'col',
    'command',
    'embed',
    'hr',
    'img',
    'input',
    'keygen',
    'link',
    'meta',
    'param',
    'source',
    'track',
    'wbr',
])

// Svelte's fragment parser implicitly ends a regular element when the next
// opening tag disallows that parent. Keep the full opening-tag omission
// relation here; written closing tags and block boundaries use leave().
const IMPLICIT_END: ReadonlyMap<string, readonly string[]> = new Map([
    ['li', ['li']],
    ['dt', ['dt', 'dd']],
    ['dd', ['dt', 'dd']],
    [
        'p',
        [
            'address',
            'article',
            'aside',
            'blockquote',
            'div',
            'dl',
            'fieldset',
            'footer',
            'form',
            'h1',
            'h2',
            'h3',
            'h4',
            'h5',
            'h6',
            'header',
            'hgroup',
            'hr',
            'main',
            'menu',
            'nav',
            'ol',
            'p',
            'pre',
            'section',
            'table',
            'ul',
        ],
    ],
    ['rt', ['rt', 'rp']],
    ['rp', ['rt', 'rp']],
    ['optgroup', ['optgroup']],
    ['option', ['option', 'optgroup']],
    ['thead', ['tbody', 'tfoot']],
    ['tbody', ['tbody', 'tfoot']],
    ['tfoot', ['tbody']],
    ['tr', ['tr', 'tbody']],
    ['td', ['td', 'th', 'tr']],
    ['th', ['td', 'th', 'tr']],
])

interface FragmentScope extends TemplateScope {
    readonly parameters: TextRegion[]
}
interface Frame {
    readonly name: string
    readonly parent: FragmentScope
}

/** Svelte fragments own their declarations; block and slot parameters belong to their child fragments. */
export function svelteMarkup(text: string): {
    scripts: readonly TagMatch[]
    guards: readonly GuardRegion[]
} {
    const scripts: TagMatch[] = []
    const guards: GuardRegion[] = []
    const frames: Frame[] = []
    let scope: FragmentScope = { parent: undefined, parameters: [] }

    const guard = (region: TextRegion, environment = scope) => {
        if (region.start < region.end)
            guards.push({ ...region, scope: environment })
    }
    const parameters = (region: TextRegion, environment = scope) => {
        if (!text.slice(region.start, region.end).trim()) return
        environment.parameters.push(region)
        guards.push({ ...region, scope: environment, kind: 'parameters' })
    }
    const enter = (name: string) => {
        const parent = scope
        frames.push({ name, parent })
        scope = { parent, parameters: [] }
        return parent
    }
    const leave = (name: string) => {
        const index = frames.findLastIndex((frame) => frame.name === name)
        const frame = frames[index]
        if (frame) {
            scope = frame.parent
            frames.length = index
        }
    }

    const closeBefore = (name: string) => {
        const frame = frames.at(-1)
        if (frame && IMPLICIT_END.get(frame.name)?.includes(name)) {
            frames.pop()
            scope = frame.parent
        }
    }

    braceExpressions(text, [], {
        svelte: true,
        onRawTag(tag, expressions) {
            closeBefore(tag.name)
            if (frames.length === 0) {
                if (tag.name === 'script') scripts.push(tag)
                return
            }
            for (const expression of expressions) guard(expression)
            if (executableScript(tag))
                guards.push({ ...tag.body, kind: 'statements' })
        },
        onTag(tag, expressions) {
            if (tag.closing) {
                leave(tag.name)
                return
            }
            closeBefore(tag.name)
            const slots = slotParameters(text, tag, expressions)
            for (const expression of expressions)
                if (!slots.includes(expression)) guard(expression)
            if (tag.selfClosing || VOID.has(tag.name)) return
            enter(tag.name)
            for (const slot of slots) parameters(slot)
        },
        onExpression(region) {
            const marker = /^([#:@/])([a-z]+)\b/u.exec(
                text.slice(region.start, region.end)
            )
            if (!marker) {
                guard(region)
                return
            }
            const kind = marker[2] ?? ''
            const body = {
                start: region.start + marker[0].length,
                end: region.end,
            }
            switch (marker[1]) {
                case '#': {
                    const parent = enter('#' + kind)
                    if (kind === 'each') {
                        const as = topLevelWord(text, body, AS, true)
                        if (!as) {
                            guard(body, parent)
                            break
                        }
                        guard({ start: body.start, end: as.start }, parent)
                        const binding = { start: as.end, end: body.end }
                        const key = topLevelPunctuation(text, binding, '(')
                        parameters({
                            start: binding.start,
                            end: key?.start ?? binding.end,
                        })
                        if (key) guard({ start: key.start, end: binding.end })
                    } else if (kind === 'await') {
                        const branch = topLevelWord(text, body, AWAIT_BRANCH)
                        guard(
                            {
                                start: body.start,
                                end: branch?.start ?? body.end,
                            },
                            parent
                        )
                        if (branch)
                            parameters({ start: branch.end, end: body.end })
                    } else if (kind === 'snippet') {
                        const open = topLevelPunctuation(text, body, '(')
                        if (open) {
                            parameters(
                                { start: body.start, end: open.start },
                                parent
                            )
                            parameters({ start: open.start, end: body.end })
                        }
                    } else guard(body, parent)
                    break
                }
                case ':': {
                    const index = frames.findLastIndex((frame) =>
                        frame.name.startsWith('#')
                    )
                    const frame = frames[index]
                    if (!frame) break
                    frames.length = index + 1
                    scope = { parent: frame.parent, parameters: [] }
                    if (kind === 'then' || kind === 'catch') parameters(body)
                    else if (kind === 'else') {
                        const condition = /^\s*if\b/u.exec(
                            text.slice(body.start, body.end)
                        )
                        if (condition)
                            guard(
                                {
                                    start: body.start + condition[0].length,
                                    end: body.end,
                                },
                                frame.parent
                            )
                    }
                    break
                }
                case '/':
                    leave('#' + kind)
                    break
                case '@': {
                    if (kind === 'const') {
                        const equals = topLevelPunctuation(text, body, '=')
                        if (equals) {
                            parameters({ start: body.start, end: equals.start })
                            guard({ start: equals.end, end: body.end })
                        } else guard(body)
                    } else guard(body)
                    break
                }
            }
        },
    })
    return { scripts, guards }
}

const ATTRIBUTE_NAME = /[^\s=/>{}]+/uy

/** A let: attribute's parameter is a binding pattern, not an expression in the parent. */
function slotParameters(
    text: string,
    tag: MarkupTag,
    expressions: readonly TextRegion[]
): TextRegion[] {
    const slots: TextRegion[] = []
    if (!text.slice(tag.attributes.start, tag.attributes.end).includes('let:'))
        return slots
    const byOpen = new Map(
        expressions.map((region) => [region.start - 1, region])
    )
    let at = tag.attributes.start
    const limit = tag.attributes.end
    const space = () => {
        while (at < limit && /\s/u.test(text.charAt(at))) at++
    }
    while (at < limit) {
        space()
        const spread = byOpen.get(at)
        if (spread) {
            at = spread.end + 1
            continue
        }
        ATTRIBUTE_NAME.lastIndex = at
        const match = ATTRIBUTE_NAME.exec(text)
        if (!match) {
            at++
            continue
        }
        const start = at
        const name = match[0]
        at = ATTRIBUTE_NAME.lastIndex
        space()
        let value: TextRegion | undefined
        if (text[at] === '=') {
            at++
            space()
            const quote =
                text[at] === '"' || text[at] === "'" ? text[at++] : undefined
            const valueStart = at
            while (
                at < limit &&
                (quote ? text[at] !== quote : !/\s/u.test(text.charAt(at)))
            ) {
                const expression = byOpen.get(at)
                if (expression) at = expression.end + 1
                else at++
            }
            const candidate = byOpen.get(valueStart)
            if (candidate?.end === at - 1) value = candidate
            if (quote && text[at] === quote) at++
        } else if (name.startsWith('let:')) {
            value = { start: start + 4, end: start + name.length }
        }
        if (name.startsWith('let:') && value) slots.push(value)
    }
    return slots
}
