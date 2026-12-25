import type { AstDeclaration, AstEntry, CatalogueClass } from './evidence.ts'

/**
 * A declaration of a class as the key rule and cells read it
 * (keys-and-merging §3.1 step 3, §4.2): where it applies and under which
 * condition.
 */
export interface Declaration {
    /** As declared: a kebab-case CSS property or a custom property. */
    readonly property: string
    readonly value: string
    readonly important: boolean
    /** `''` for the element, else the selector of the other element it styles, at-rules aside. */
    readonly target: string
    /** Whether a nested rule selects another element or a pseudo-element. */
    readonly foreign: boolean
    /** Inside an at-rule (`@media`, `@supports`, …). */
    readonly insideAtRule: boolean
    /**
     * What it applies under at its target: the at-rules and the selectors that do not choose the target
     * (`&:hover` on the element), in path order, joined by a space; `''` when nothing.
     */
    readonly condition: string
    /**
     * Writer evidence (§3.4): outside any at-rule, and, on the element,
     * outside any nested selector.
     */
    readonly unconditional: boolean
}

/**
 * The parts of `selector` at parenthesis and bracket depth 0, split at `separator` (`,` for a selector list, or a
 * combinator for compounds): each part keeps its nested text.
 */
function topLevel(
    selector: string,
    split: (selector: string, index: number) => number
): string[] {
    const parts: string[] = []
    let depth = 0
    let quote: string | null = null
    let start = 0
    for (let index = 0; index < selector.length; index += 1) {
        const char = selector[index]!
        if (quote !== null) {
            if (char === '\\') index += 1
            else if (char === quote) quote = null
            continue
        }
        if (char === '\\') index += 1
        else if (char === '"' || char === "'") quote = char
        else if (char === '(' || char === '[') depth += 1
        else if (char === ')' || char === ']') depth -= 1
        else if (depth === 0) {
            const width = split(selector, index)
            if (width > 0) {
                parts.push(selector.slice(start, index))
                start = index + width
                index += width - 1
            }
        }
    }
    parts.push(selector.slice(start))
    return parts.map((part) => part.trim()).filter((part) => part.length > 0)
}

/** Selector-list commas. */
const listComma = (selector: string, index: number): number =>
    selector[index] === ',' ? 1 : 0

/** A combinator: whitespace, `>`, `+` or `~`, with the whitespace around it. */
const combinator = (selector: string, index: number): number => {
    if (!/[\s>+~]/u.test(selector[index]!)) return 0
    let end = index
    while (end < selector.length && /[\s>+~]/u.test(selector[end]!)) end += 1
    return end - index
}

/** Functional pseudo-classes whose arguments are selectors the element itself must match. */
const MATCHING = /:(?:is|where|matches|-webkit-any|-moz-any)\($/u

interface SelectorSubject {
    readonly selector: string
    readonly foreign: boolean
}

interface MatchingArgument {
    readonly start: number
    readonly end: number
    readonly subjects: readonly SelectorSubject[]
}

/** End of a matching pseudo-class's argument, respecting quoted/escaped text. */
function argumentEnd(subject: string, start: number): number {
    let depth = 1
    let quote: string | null = null
    for (let index = start; index < subject.length; index += 1) {
        const char = subject[index]
        if (char === '\\') index += 1
        else if (quote !== null) {
            if (char === quote) quote = null
        } else if (char === '"' || char === "'") quote = char
        else if (char === '(' || char === '[') depth += 1
        else if (char === ')' || char === ']') {
            depth -= 1
            if (depth === 0) return index
        }
    }
    return subject.length
}

/**
 * Resolve the subject (last compound) of a complex selector. An explicit
 * subject ampersand is the element; other matching pseudo-classes constrain
 * it. Without that ampersand, positive matching functions can themselves
 * choose the element or a different subject. Keep their alternatives.
 */
function complexSubjects(complex: string): readonly SelectorSubject[] {
    const single = (foreign: boolean): readonly SelectorSubject[] => [
        { selector: complex, foreign },
    ]
    if (!complex.includes('&')) return single(true)
    const subject = topLevel(complex, combinator).at(-1) ?? ''
    let depth = 0
    let quote: string | null = null
    let ownAmpersand = false
    const matching: MatchingArgument[] = []
    for (let index = 0; index < subject.length; index += 1) {
        const char = subject[index]
        if (char === '\\') {
            index += 1
            continue
        }
        if (quote !== null) {
            if (char === quote) quote = null
            continue
        }
        if (char === '"' || char === "'") quote = char
        else if (char === '(' || char === '[') {
            if (
                char === '(' &&
                depth === 0 &&
                MATCHING.test(subject.slice(0, index + 1))
            ) {
                const start = index + 1
                const end = argumentEnd(subject, start)
                const argument = subject.slice(start, end)
                if (argument.includes('&'))
                    matching.push({
                        start,
                        end,
                        subjects: selectorSubjects(argument),
                    })
                index = end
                continue
            }
            depth += 1
        } else if (char === ')' || char === ']') depth -= 1
        else if (depth === 0) {
            if (char === ':' && subject[index + 1] === ':') return single(true)
            if (char === '&') ownAmpersand = true
        }
    }
    if (ownAmpersand) return single(false)
    if (matching.length === 0) return single(true)

    // Expand only positive functions that choose the subject, not conditions
    // such as &:has(...), &:not(...) or &:is(...).
    let alternatives: SelectorSubject[] = [{ selector: '', foreign: false }]
    let cursor = 0
    for (const argument of matching) {
        const prefix = subject.slice(cursor, argument.start)
        alternatives = alternatives.flatMap((earlier) =>
            argument.subjects.map((branch) => ({
                selector: earlier.selector + prefix + branch.selector,
                foreign: earlier.foreign || branch.foreign,
            }))
        )
        cursor = argument.end
    }
    const prefix = complex.slice(0, complex.length - subject.length)
    const suffix = subject.slice(cursor)
    return alternatives.map((branch) => ({
        selector: prefix + branch.selector + suffix,
        foreign: branch.foreign,
    }))
}

/** The four pseudo-elements CSS also permits in legacy single-colon syntax. */
const LEGACY_PSEUDO =
    /^::?(before|after|first-letter|first-line)(?![\w\u0080-\u{10ffff}\\(-])/iu

/** Canonicalize pseudo-element spelling outside attribute values and escaped text. */
function canonicalSelector(selector: string): string {
    if (!selector.includes(':')) return selector
    let result = ''
    let cursor = 0
    let quote: string | null = null
    let attribute = 0
    for (let index = 0; index < selector.length; index++) {
        const char = selector[index]
        if (char === '\\') index++
        else if (quote !== null) {
            if (char === quote) quote = null
        } else if (char === '"' || char === "'") quote = char
        else if (char === '[') attribute++
        else if (char === ']') attribute--
        else if (char === ':' && attribute === 0) {
            const match = LEGACY_PSEUDO.exec(selector.slice(index))
            const name = match?.[1]
            if (match && name !== undefined) {
                result +=
                    selector.slice(cursor, index) + '::' + name.toLowerCase()
                index += match[0].length - 1
                cursor = index + 1
            } else if (selector[index + 1] === ':') index++
        }
    }
    return cursor === 0 ? selector : result + selector.slice(cursor)
}

/** Selector placement is a pure, bounded memo of the selector's syntax. */
const SUBJECTS = new Map<string, readonly SelectorSubject[]>()

function selectorSubjects(selector: string): readonly SelectorSubject[] {
    const known = SUBJECTS.get(selector)
    if (known !== undefined) return known
    if (SUBJECTS.size >= 8192) SUBJECTS.clear()
    const subjects = topLevel(canonicalSelector(selector), listComma).flatMap(
        complexSubjects
    )
    SUBJECTS.set(selector, subjects)
    return subjects
}

/** Whether any alternative styles another element or pseudo-element. */
export function selectsOtherElement(selector: string): boolean {
    return selectorSubjects(selector).some((subject) => subject.foreign)
}

const isAtRule = (part: string): boolean => part.startsWith('@')

interface SubjectPath {
    readonly parts: readonly string[]
    readonly foreign: boolean
}

/** A declaration directly on the element, without allocating a subject list. */
function rootDeclaration(declaration: AstDeclaration): Declaration {
    return {
        property: declaration.property,
        value: declaration.value,
        important: declaration.important,
        target: '',
        foreign: false,
        insideAtRule: false,
        condition: '',
        unconditional: true,
    }
}

/** One declaration record for every subject, preserving the original CSS candidate. */
export function placeDeclarations(
    declaration: AstDeclaration
): readonly Declaration[] {
    if (declaration.path.length === 0) return [rootDeclaration(declaration)]
    let paths: SubjectPath[] = [{ parts: [], foreign: false }]
    for (const part of declaration.path) {
        const alternatives = isAtRule(part)
            ? [{ selector: part, foreign: false }]
            : selectorSubjects(part)
        paths = paths.flatMap((path) =>
            alternatives.map((branch) => ({
                parts:
                    branch.selector === '&'
                        ? path.parts
                        : [...path.parts, branch.selector],
                foreign: path.foreign || branch.foreign,
            }))
        )
    }
    return paths.map(({ parts, foreign }) => {
        const atRules = parts.filter(isAtRule)
        const insideAtRule = atRules.length > 0
        return {
            property: declaration.property,
            value: declaration.value,
            important: declaration.important,
            target: foreign
                ? parts.filter((part) => !isAtRule(part)).join(' ')
                : '',
            foreign,
            insideAtRule,
            condition: (foreign ? atRules : parts).join(' '),
            unconditional: foreign ? !insideAtRule : parts.length === 0,
        }
    })
}

/** Placed declarations by entry: the variable graph and each class's fact place the same entry. */
const PLACED = new WeakMap<AstEntry, readonly Declaration[]>()

/**
 * The declarations of one AST entry, placed. A root rule that is not the
 * class's own selects another element; a declaration without a value says
 * nothing. The answer is shared, so it is frozen.
 */
export function entryDeclarations(entry: AstEntry): readonly Declaration[] {
    const known = PLACED.get(entry)
    if (known !== undefined) return known
    const out: Declaration[] = []
    for (const declaration of entry.declarations) {
        if (declaration.value.length === 0) continue
        if (entry.topSelector === null && declaration.path.length === 0) {
            out.push(Object.freeze(rootDeclaration(declaration)))
            continue
        }
        for (const placed of placeDeclarations(
            entry.topSelector === null
                ? declaration
                : {
                      ...declaration,
                      path: [entry.topSelector, ...declaration.path],
                  }
        ))
            out.push(Object.freeze(placed))
    }
    const placed = Object.freeze(out)
    PLACED.set(entry, placed)
    return placed
}

/** Every declaration of a class, in CSS order. */
export function classDeclarations(
    evidence: CatalogueClass
): readonly Declaration[] {
    return evidence.entries.length === 1
        ? entryDeclarations(evidence.entries[0]!)
        : evidence.entries.flatMap((entry) => entryDeclarations(entry))
}

/** Uniform emitted declaration priority, or null when it cannot certify narrowing. */
export function effectiveImportance(
    declarations: readonly Declaration[]
): boolean | null {
    const important = declarations[0]?.important ?? false
    return declarations.every(
        (declaration) => declaration.important === important
    )
        ? important
        : null
}

const VAR_REFERENCE = /var\(\s*(--[^),\s]+)/gu
const NO_VARIABLES: readonly string[] = Object.freeze([])
/** By value: Tailwind's classes repeat their values; bounded, since a dev session sees ever new ones. */
const VARIABLE_READS = new Map<string, readonly string[]>()
const VARIABLE_READS_LIMIT = 65_536

/** The custom properties a value reads, in order of first reference. The answer is shared, so it is frozen. */
export function referencedVariables(value: string): readonly string[] {
    let reads = VARIABLE_READS.get(value)
    if (reads === undefined) {
        if (!value.includes('var(')) return NO_VARIABLES
        if (VARIABLE_READS.size >= VARIABLE_READS_LIMIT) VARIABLE_READS.clear()
        reads = Object.freeze([
            ...new Set(
                Array.from(value.matchAll(VAR_REFERENCE), (match) => match[1]!)
            ),
        ])
        VARIABLE_READS.set(value, reads)
    }
    return reads
}

/** The variable of a value that is exactly one `var(--v[, fallback])`, or null. */
export function singleVariable(value: string): string | null {
    const match = /^var\(\s*(--[\w-]+)/u.exec(value)
    if (!match) return null
    let depth = 0
    for (let index = 0; index < value.length; index += 1) {
        const char = value[index]
        if (char === '(') depth += 1
        else if (char === ')') {
            depth -= 1
            if (depth === 0)
                return index === value.length - 1 ? match[1]! : null
        }
    }
    return null
}
