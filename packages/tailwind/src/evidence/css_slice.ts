import { PrintedSheet } from './candidate_rules.ts'
import {
    addSelectorClasses,
    hasCommentInRange,
    hasUnquotedUrl,
    isCssWhitespace,
    isKeyframesAtRuleName,
    matchSelectorClasses,
    readAtRuleName,
    scanStatementHeader,
    skipBalancedBlock,
    skipFlatBlockAt,
} from './css_scan.ts'

/**
 * Slices printed rules for `candidates` directly from `css` in a single CSS-Syntax scan, without reparsing the whole
 * stylesheet with PostCSS. Byte-identical to `new PrintedSheet(css).rules(candidates)`: matched rule nodes and their
 * enclosing wrappers keep their exact original whitespace and text. When the sheet has `@keyframes` and a matched rule
 * mentions `animation`, that candidate delegates to `PrintedSheet` so `var()` resolution and keyframes attachment
 * remain exact.
 */
export function slicePrintedRules(
    css: string,
    candidates: readonly string[]
): Readonly<Record<string, string | null>> {
    if (candidates.length === 0) return Object.freeze({})
    const wanted = new Set(candidates)
    const scan = new CssRuleScanner(css, wanted).scan()
    if (scan === null) return new PrintedSheet(css).rules(candidates)

    let fallbackSheet: PrintedSheet | null = null
    const entries: [string, string | null][] = []
    for (const candidate of candidates) {
        const matched = scan.matches.get(candidate)
        if (matched === undefined || matched.length === 0) {
            entries.push([candidate, null])
            continue
        }
        if (scan.hasKeyframes && hasAnimationMention(matched)) {
            fallbackSheet ??= new PrintedSheet(css)
            entries.push([candidate, fallbackSheet.slice(candidate)])
            continue
        }
        entries.push([candidate, renderMatched(matched, scan.rootAfter)])
    }
    return Object.freeze(Object.fromEntries(entries))
}

/**
 * Slices printed rules for `candidates` from `smallCss` (built with `candidates` alone) iff every candidate is
 * provably isolated from `committedCss`: `committedCss` contains none of the class tokens in any matched rule's
 * selector, no matched rule mentions `animation` or has an enclosing rule wrapper, and when `committedCss` is
 * non-empty every matched rule's outermost node already has a non-empty leading separator. Returns `null` when any
 * candidate is not isolated so the caller falls back to base's fresh-compiler build of `committed ∪ candidates` and
 * slices the full sheet.
 */
export function sliceIsolatedPrintedRules(
    smallCss: string,
    candidates: readonly string[],
    committedCss: string,
    committedClasses?: ReadonlySet<string> | null
): Readonly<Record<string, string | null>> | null {
    if (candidates.length === 0) return Object.freeze({})
    const wanted = new Set(candidates)
    const scan = new CssRuleScanner(smallCss, wanted).scan()
    if (scan === null) return null

    const allClasses = new Set<string>(candidates)
    for (const candidate of candidates) {
        const matched = scan.matches.get(candidate)
        if (matched === undefined || matched.length === 0) return null
        if (hasAnimationMention(matched)) return null
        for (const rule of matched) {
            if (rule.wrappers.some((wrapper) => wrapper.isRule)) return null
            const outerBefore =
                rule.wrappers.length > 0
                    ? rule.wrappers[0]!.before
                    : rule.before
            if (committedCss.length > 0 && outerBefore === '') return null
            addSelectorClasses(rule.text, 0, rule.headerLen, allClasses)
        }
    }
    if (committedCss.length > 0) {
        if (committedClasses !== undefined) {
            if (committedClasses === null) return null
            for (const cls of allClasses)
                if (committedClasses.has(cls)) return null
        } else {
            const overlaps = hasAnySelectorClass(committedCss, allClasses)
            if (overlaps !== false) return null
        }
    }

    const entries: [string, string | null][] = []
    for (const candidate of candidates) {
        const matched = scan.matches.get(candidate)!
        entries.push([candidate, renderMatched(matched, scan.rootAfter)])
    }
    return Object.freeze(Object.fromEntries(entries))
}

/**
 * Collects every class token appearing in any rule selector of `css` without PostCSS parsing. Returns `null` if the
 * stylesheet is malformed or requires conservative fallback.
 */
export function collectSelectorClasses(
    css: string
): ReadonlySet<string> | null {
    const len = css.length
    if ((len > 0 && css.charCodeAt(0) === 0xfeff) || hasUnquotedUrl(css))
        return null
    const out = new Set<string>()
    let pos = 0
    let depth = 0
    while (pos < len) {
        const code = css.charCodeAt(pos)
        if (isCssWhitespace(code)) {
            pos++
            continue
        }
        if (code === 47 && css.charCodeAt(pos + 1) === 42) {
            const end = css.indexOf('*/', pos + 2)
            if (end === -1) return null
            pos = end + 2
            continue
        }
        if (code === 125) {
            if (depth === 0) return null
            depth--
            pos++
            continue
        }
        const headerStart = pos
        const header = scanStatementHeader(css, len, headerStart)
        pos = header.pos
        if (header.term === -1) return null
        if (header.term === 59) {
            pos++
            continue
        }
        if (header.term === 125) continue
        const openPos = pos
        if (css.charCodeAt(headerStart) === 64) {
            const name = readAtRuleName(css, headerStart + 1, openPos)
            if (isKeyframesAtRuleName(name)) {
                if (name !== 'keyframes') return null
                const closePos = skipBalancedBlock(css, len, openPos)
                if (closePos === -1) return null
                pos = closePos + 1
                continue
            }
            depth++
            pos = openPos + 1
            continue
        }
        addSelectorClasses(css, headerStart, openPos, out)
        const flatClose = skipFlatBlockAt(css, len, openPos)
        if (flatClose === -2) return null
        if (flatClose >= 0) {
            pos = flatClose + 1
            continue
        }
        depth++
        pos = openPos + 1
    }
    return depth === 0 ? out : null
}

interface WrapperFrame {
    readonly before: string
    readonly header: string
    readonly headerStart: number
    readonly headerLen: number
    readonly isRule: boolean
    readonly matchedFor: readonly string[] | null
    after: string
}

interface MatchedRule {
    readonly kind: 'rule'
    readonly before: string
    readonly text: string
    readonly headerLen: number
    readonly wrappers: readonly WrapperFrame[]
}

interface WrapperGroup {
    readonly kind: 'wrapper'
    readonly wrapper: WrapperFrame
    readonly children: (WrapperGroup | MatchedRule)[]
    readonly byWrapper: Map<WrapperFrame, WrapperGroup>
}

interface RootGroup {
    readonly children: (WrapperGroup | MatchedRule)[]
    readonly byWrapper: Map<WrapperFrame, WrapperGroup>
}

interface ScanResult {
    readonly matches: ReadonlyMap<string, MatchedRule[]>
    readonly hasKeyframes: boolean
    readonly rootAfter: string
}

const ANIMATION_MENTION = /animation/iu

function hasAnimationMention(rules: readonly MatchedRule[]): boolean {
    for (const rule of rules) if (ANIMATION_MENTION.test(rule.text)) return true
    return false
}

function renderMatched(
    rules: readonly MatchedRule[],
    rootAfter: string
): string {
    const root: RootGroup = { children: [], byWrapper: new Map() }
    for (const rule of rules) {
        let group: RootGroup | WrapperGroup = root
        for (const wrapper of rule.wrappers) {
            let next: WrapperGroup | undefined = group.byWrapper.get(wrapper)
            if (next === undefined) {
                next = {
                    kind: 'wrapper',
                    wrapper,
                    children: [],
                    byWrapper: new Map(),
                }
                group.byWrapper.set(wrapper, next)
                group.children.push(next)
            }
            group = next
        }
        group.children.push(rule)
    }
    return stringifyChildren(root.children) + rootAfter
}

function stringifyChildren(
    children: readonly (WrapperGroup | MatchedRule)[]
): string {
    let out = ''
    for (const child of children) {
        if (child.kind === 'rule') {
            out += child.before + child.text
        } else {
            out +=
                child.wrapper.before +
                child.wrapper.header +
                stringifyChildren(child.children) +
                child.wrapper.after +
                '}'
        }
    }
    return out
}

/**
 * Single-pass CSS Syntax scanner that extracts only rules matching `wanted` and their enclosing wrappers. Returns
 * `null` on unbalanced braces/strings/comments so the caller falls back to PostCSS.
 */
class CssRuleScanner {
    readonly #css: string
    readonly #len: number
    readonly #wanted: ReadonlySet<string>
    readonly #single: boolean
    readonly #matches = new Map<string, MatchedRule[]>()
    readonly #stack: WrapperFrame[] = []
    #pos = 0
    #hasKeyframes = false
    #bailOut = false

    constructor(css: string, wanted: ReadonlySet<string>) {
        this.#css = css
        this.#len = css.length
        this.#wanted = wanted
        this.#single = wanted.size === 1
    }

    scan(): ScanResult | null {
        const css = this.#css
        const len = this.#len
        // CSS Syntax Level 3 §4.3.6 (unquoted url-token) & UTF-8 BOM: bail out to PrintedSheet.
        if ((len > 0 && css.charCodeAt(0) === 0xfeff) || hasUnquotedUrl(css))
            return null
        let wsStart = 0

        while (this.#pos < len) {
            const code = css.charCodeAt(this.#pos)
            if (isCssWhitespace(code)) {
                this.#pos++
                continue
            }
            if (code === 47 && css.charCodeAt(this.#pos + 1) === 42) {
                const end = css.indexOf('*/', this.#pos + 2)
                if (end === -1) return null
                this.#pos = end + 2
                wsStart = this.#pos
                continue
            }
            if (code === 125) {
                const frame = this.#stack.pop()
                if (frame === undefined) return null
                frame.after = css.slice(wsStart, this.#pos)
                const closePos = this.#pos
                this.#pos++
                if (frame.matchedFor !== null) {
                    this.#recordMatch(
                        frame.matchedFor,
                        frame.headerStart,
                        frame.before,
                        css.slice(frame.headerStart, closePos + 1),
                        frame.headerLen,
                        this.#stack.slice()
                    )
                    if (this.#bailOut) return null
                }
                wsStart = this.#pos
                continue
            }

            const headerStart = this.#pos
            const header = scanStatementHeader(css, len, headerStart)
            this.#pos = header.pos
            if (header.term === -1) return null

            if (header.term === 59) {
                this.#pos++
                wsStart = this.#pos
                continue
            }
            if (header.term === 125) {
                if (hasCommentInRange(css, headerStart, this.#pos)) return null
                let afterStart = this.#pos
                while (
                    afterStart > headerStart &&
                    isCssWhitespace(css.charCodeAt(afterStart - 1))
                )
                    afterStart--
                wsStart = afterStart
                continue
            }

            const openPos = this.#pos
            if (css.charCodeAt(headerStart) === 64) {
                if (hasCommentInRange(css, headerStart, openPos)) return null
                const name = readAtRuleName(css, headerStart + 1, openPos)
                // CSS Syntax Level 3 §5.4.2: ASCII-case-insensitive at-rule names; bail out on non-standard *keyframes.
                if (isKeyframesAtRuleName(name)) {
                    if (name !== 'keyframes') return null
                    this.#hasKeyframes = true
                    const closePos = skipBalancedBlock(css, len, openPos)
                    if (closePos === -1) return null
                    this.#pos = closePos + 1
                    wsStart = this.#pos
                    continue
                }
                this.#stack.push({
                    before: css.slice(wsStart, headerStart),
                    header: css.slice(headerStart, openPos + 1),
                    headerStart,
                    headerLen: openPos - headerStart,
                    isRule: false,
                    matchedFor: null,
                    after: '',
                })
                this.#pos = openPos + 1
                wsStart = this.#pos
                continue
            }

            const matched = matchSelectorClasses(
                css,
                headerStart,
                openPos,
                this.#wanted
            )
            if (matched !== null && this.#single) {
                const closePos = skipBalancedBlock(css, len, openPos)
                if (closePos === -1) return null
                this.#recordMatch(
                    matched,
                    headerStart,
                    css.slice(wsStart, headerStart),
                    css.slice(headerStart, closePos + 1),
                    openPos - headerStart,
                    this.#stack.slice()
                )
                if (this.#bailOut) return null
                this.#pos = closePos + 1
                wsStart = this.#pos
                continue
            }
            if (matched === null) {
                const flatClose = skipFlatBlockAt(css, len, openPos)
                if (flatClose === -2) return null
                if (flatClose >= 0) {
                    this.#pos = flatClose + 1
                    wsStart = this.#pos
                    continue
                }
            }
            if (hasCommentInRange(css, headerStart, openPos)) return null
            this.#stack.push({
                before: css.slice(wsStart, headerStart),
                header: css.slice(headerStart, openPos + 1),
                headerStart,
                headerLen: openPos - headerStart,
                isRule: true,
                matchedFor: matched,
                after: '',
            })
            this.#pos = openPos + 1
            wsStart = this.#pos
        }

        if (this.#stack.length > 0 || this.#bailOut) return null
        return {
            matches: this.#matches,
            hasKeyframes: this.#hasKeyframes,
            rootAfter: css.slice(wsStart, len),
        }
    }

    #recordMatch(
        matchedFor: readonly string[],
        headerStart: number,
        before: string,
        text: string,
        headerLen: number,
        wrappers: readonly WrapperFrame[]
    ): void {
        // Bail out on zero-whitespace abutment after a comment, `;`, `{`, or `}` around a matched node or wrapper.
        if (
            (headerStart > 0 && before === '') ||
            wrappers.some(
                (wrapper) => wrapper.headerStart > 0 && wrapper.before === ''
            )
        ) {
            this.#bailOut = true
            return
        }
        const entry: MatchedRule = {
            kind: 'rule',
            before,
            text,
            headerLen,
            wrappers,
        }
        for (const candidate of matchedFor) {
            if (ancestorMatchedFor(wrappers, candidate)) continue
            let list = this.#matches.get(candidate)
            if (list === undefined) {
                list = []
                this.#matches.set(candidate, list)
            }
            list.push(entry)
        }
    }
}

function ancestorMatchedFor(
    wrappers: readonly WrapperFrame[],
    candidate: string
): boolean {
    for (const wrapper of wrappers)
        if (
            wrapper.matchedFor !== null &&
            wrapper.matchedFor.includes(candidate)
        )
            return true
    return false
}

/**
 * Returns `true` if any rule selector in `css` contains a class token in `wanted`, `false` if none do, or `null` if
 * `css` is malformed (unbalanced braces/strings/comments) or requires conservative fallback.
 */
function hasAnySelectorClass(
    css: string,
    wanted: ReadonlySet<string>
): boolean | null {
    const len = css.length
    if ((len > 0 && css.charCodeAt(0) === 0xfeff) || hasUnquotedUrl(css))
        return null
    let pos = 0
    let depth = 0
    while (pos < len) {
        const code = css.charCodeAt(pos)
        if (isCssWhitespace(code)) {
            pos++
            continue
        }
        if (code === 47 && css.charCodeAt(pos + 1) === 42) {
            const end = css.indexOf('*/', pos + 2)
            if (end === -1) return null
            pos = end + 2
            continue
        }
        if (code === 125) {
            if (depth === 0) return null
            depth--
            pos++
            continue
        }
        const headerStart = pos
        const header = scanStatementHeader(css, len, headerStart)
        pos = header.pos
        if (header.term === -1) return null
        if (header.term === 59) {
            pos++
            continue
        }
        if (header.term === 125) continue
        const openPos = pos
        if (css.charCodeAt(headerStart) === 64) {
            const name = readAtRuleName(css, headerStart + 1, openPos)
            if (isKeyframesAtRuleName(name)) {
                if (name !== 'keyframes') return null
                const closePos = skipBalancedBlock(css, len, openPos)
                if (closePos === -1) return null
                pos = closePos + 1
                continue
            }
            depth++
            pos = openPos + 1
            continue
        }
        if (matchSelectorClasses(css, headerStart, openPos, wanted) !== null)
            return true
        const flatClose = skipFlatBlockAt(css, len, openPos)
        if (flatClose === -2) return null
        if (flatClose >= 0) {
            pos = flatClose + 1
            continue
        }
        depth++
        pos = openPos + 1
    }
    return depth === 0 ? false : null
}
