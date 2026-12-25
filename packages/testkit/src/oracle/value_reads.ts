/**
 * How the registered utilities read a candidate's value. A value looked up or compared whole is a class of a word the
 * oracle holds. A value taken apart (`value.split('-')`, `value[0]`, a pattern) can be one that stands nowhere, built of
 * parts that do; which ones is not known, so a root that reads a value in a way nobody reviewed has no full universe.
 */
import { syntheticCandidatesOf } from './candidate_shape.ts'
import type { InstalledTailwind, OracleDesignSystem } from './installed.ts'
import { instrumentModules } from './instrumented.ts'
import { watchLookups } from './lookups.ts'
import type { ValueRead } from './protocol.ts'
import { neutralRule } from './variant_probe.ts'
import { loadParser, NEVER } from './words.ts'

/** What every value asked about ends with, or its percentage does: no text of Tailwind's, a plugin's or a theme's holds it. */
const END = '\u0298'

const MARK = `qqzmark${END}`

/**
 * A number no table of Tailwind's, a plugin's or a theme's compares with, and no index of a text reaches: what a value
 * that begins with it parses to, whole (`parseFloat`, `Number`) or as an integer (`parseInt`). A number marks nothing, so
 * it is told by itself.
 */
const NUMBER = 2 ** 40 + 0.5

/** Below what a number made of `NUMBER` falls only when divided by a million or more. */
const DERIVED = 2 ** 20

/**
 * Whether `value` is the number asked about, or one made of it: scaled (`n * 100`), rounded or offset, it stays far above
 * any count or index a utility compares. Told without a collection: the watch sees every collection's lookups.
 */
const isNumber = (value: unknown): boolean =>
    typeof value === 'number' &&
    Number.isFinite(value) &&
    Math.abs(value) >= DERIVED

/**
 * The length of a value no test of Tailwind's, a plugin's or a theme's compares with, nor any number near it gives; the
 * shorter values have every length a short name has, so a test of the length (`value.length === 3`, `value.length < 5`)
 * lets one of them through to what reads it, and a test of a longer one by equality is told.
 */
const LENGTH = 1021

const SHORTEST = 16

const VALUES = [
    MARK,
    `${MARK}-${MARK}`,
    `${MARK}-${MARK}-${MARK}`,
    `${MARK}.${MARK}`,
    `1${MARK}`,
    `${MARK}%`,
    `${NUMBER}`,
    // A percentage of it: what a utility that checks a number's spelling (`/^\d*\.?\d+%$/`) lets through.
    `${NUMBER}%`,
    `${NUMBER}${MARK}`,
    ...Array.from({ length: SHORTEST }, (_, at) => END.padStart(at + 1, 'q')),
    // The same lengths with a number in front: what a test of the length lets through to a parse (`parseFloat`) has one.
    ...Array.from({ length: SHORTEST - 1 }, (_, at) =>
        END.padStart(at + 2, '1')
    ),
    END.padStart(LENGTH, 'q'),
]

/**
 * How many times a value is asked about again with what a utility searched it for (`CallWatch.searched`): a test that
 * passes once one text stands in the value (`value.includes(".")`) can lead to another (`value.startsWith("-")`).
 */
const ROUNDS = 3

/** The most values one round asks about again. */
const WIDEST = 4096

/** What the probe reports when it stops following searches: a utility that searches this much is reviewed by hand. */
const UNFOLLOWED = 'value searched past the probe'

/** The longest text a search for one is put into a value for: a sign, a point, a unit. */
const PART = 8

/** The reads that make no name of parts, and why. `value%` is a value that ends with `%`. */
const REVIEWED: ReadonlySet<string> = new Set([
    // A theme's key writes a point as `_`. A value with one is asked about too, and what its other spelling is looked up
    // among is read back (`valuesOf`), so a table of the kind has both spellings in the vocabulary.
    'value.includes(".")',
    'value.replaceAll(".","_")',
    // A percentage, and what is left of it: asked about and read back as well.
    'value.endsWith("%")',
    'value[last]==="%"',
    'value%.slice(0,-1)',
    // A number, with and without `%`: the finite obligation leaves it out.
    String.raw`/^[+-]?\d*\.?\d+(?:[eE][+-]?\d+)?$/.test(value)`,
    String.raw`/^[+-]?\d*\.?\d+(?:[eE][+-]?\d+)?%$/.test(value)`,
    // Tailwind 4.0 escapes the name of a theme variable character by character, then looks it up whole.
    '--value.charAt()',
    '--value.charCodeAt()',
])

/** The reads nobody reviewed; one that a percentage shares with every other value is told once. */
const unreviewed = (reads: ReadonlySet<string>): string[] => [
    ...new Set(
        [...reads]
            .filter((read) => !REVIEWED.has(read))
            .map((read) => read.replace(/^((?:--)?value)%/u, '$1'))
            .filter((read) => !REVIEWED.has(read))
    ),
]

/** The methods whose numbers say which part of a text they give. */
const CUTS: ReadonlySet<string> = new Set([
    'at',
    'slice',
    'substring',
    'substr',
])

/** The methods that only ask whether a text stands in another, or where. */
const SEARCHES: ReadonlySet<string> = new Set([
    'includes',
    'indexOf',
    'lastIndexOf',
    'startsWith',
    'endsWith',
])

/** What a prototype has that reads nothing of a text, or the whole of it. */
const WHOLE: ReadonlySet<PropertyKey> = new Set([
    'constructor',
    'toString',
    'valueOf',
    'compile',
    'concat',
])

const marked = (value: unknown): boolean =>
    typeof value === 'string' && includes(value, END)

const includes = (text: string, part: string): boolean =>
    Reflect.apply(INCLUDES, text, [part])

const INCLUDES = String.prototype.includes

const STARTS_WITH = String.prototype.startsWith

/** Records every read of a text that holds the mark, or of a part of it that does, while `during` runs. */
class CallWatch {
    #found: Set<string> | null = null
    /** A method's own calls are its business. */
    #depth = 0
    /** Whether the last character was read and not compared yet. */
    #last = false
    /** Whether the value asked about is its mark alone: then it is its last character too, and reading it is reading it whole. */
    #alone = false
    /** Whether the value asked about begins with `NUMBER`: then a number made of it can be compared. */
    #numeric = false
    /** The value asked about. */
    #value: string | null = null
    /** Values made of a short one asked about and a text it was searched for, to ask about next (`searched`), with the texts each holds. */
    #searched = new Map<string, readonly string[]>()
    /** Every value made of a search while `during` runs, with the texts put in it. */
    #made = new Map<string, readonly string[]>()
    /** The texts, searched for and held, the length and the first character a made value was searched on for. */
    #chained = new Set<string>()

    /** Watches from here on: what keeps a method of its own before (`const { split } = String.prototype`) is not seen. */
    constructor() {
        for (const prototype of [String.prototype, RegExp.prototype])
            for (const key of Reflect.ownKeys(prototype)) {
                const method = Reflect.getOwnPropertyDescriptor(prototype, key)
                if (!WHOLE.has(key) && typeof method?.value === 'function')
                    this.#watch(prototype, key, method)
            }
        this.#watchParsing()
    }

    /**
     * `parseFloat` and `parseInt` read a number off the front of a text and leave the rest: given a value that is no number
     * (`1.25x`), the number they find is a part of it, whatever is done with it then (scaled, clamped, rounded, compared).
     * `Number(value)` reads the whole text, so a value that is no number gives `NaN`, and the comparisons tell the rest.
     */
    #watchParsing(): void {
        for (const name of ['parseFloat', 'parseInt'] as const) {
            const parse: unknown = Reflect.get(globalThis, name)
            if (typeof parse !== 'function') continue
            const watched = (...parts: unknown[]): unknown => {
                const found = this.#depth === 0 ? this.#found : null
                const result: unknown = Reflect.apply(parse, undefined, parts)
                if (
                    found !== null &&
                    marked(parts[0]) &&
                    typeof result === 'number' &&
                    Number.isFinite(result)
                )
                    found.add(`${name}(value)`)
                return result
            }
            Reflect.set(globalThis, name, watched)
            Reflect.set(Number, name, watched)
        }
        this.#watchBounds()
    }

    /**
     * `Math.min` and `Math.max` bound a number: one made of the value, bounded to a small one (`Math.min(n, 2)`), is a
     * part of what the value says no more, and a comparison of it then answers for few values; the names it gives are no
     * words.
     */
    #watchBounds(): void {
        for (const name of ['min', 'max'] as const) {
            const bound: unknown = Reflect.get(Math, name)
            if (typeof bound !== 'function') continue
            const watched = (...parts: unknown[]): unknown => {
                const found = this.#depth === 0 ? this.#found : null
                const result: unknown = Reflect.apply(bound, Math, parts)
                if (
                    found !== null &&
                    this.#numeric &&
                    parts.some(isNumber) &&
                    !isNumber(result)
                )
                    found.add(`Math.${name}(number(value))`)
                return result
            }
            Reflect.set(Math, name, watched)
        }
    }

    /** Before each value `during` asks about. */
    asking(value: string): void {
        this.#unread()
        this.#value = value
        this.#alone = value === END
        // Not by `startsWith`: the watch sees the prototype's methods.
        this.#numeric = Reflect.apply(STARTS_WITH, value, [String(NUMBER)])
    }

    during(work: () => void): Set<string> {
        const found = new Set<string>()
        this.#found = found
        this.#depth = 0
        this.#last = false
        this.#alone = false
        this.#numeric = false
        this.#searched = new Map()
        this.#made = new Map()
        this.#chained = new Set()
        try {
            work()
            this.#unread()
        } finally {
            this.#found = null
            this.#value = null
        }
        return found
    }

    /**
     * The values to ask about next, and from here on none: each short value asked about that a utility searched for a
     * text it lacks (`value.includes(".")`, `value.endsWith("px")`), with that text put in, at the value's length and one
     * longer. A test of a part, of its place or of the length then lets one of them through to what reads it.
     */
    searched(): string[] {
        const values = [...this.#searched.keys()]
        for (const [value, held] of this.#searched) this.#made.set(value, held)
        this.#searched = new Map()
        return values
    }

    /**
     * A search of the value asked about for `needle`: values that hold it, when the value is short and lacks it. A
     * character (a sign, a point, a slash) goes in at every place; a longer text (a unit, a function's name) in front,
     * after the first character, before the mark and after it. Each goes in as well after as many characters before
     * the mark are dropped, so a value of every length holds it. A value made this way is searched on only for a
     * character, and once for each length, first character (a number made of it begins there) and texts it holds: a
     * word in it already says what kind of value it is, a
     * utility that tries a list of words (the math functions) would otherwise multiply them, and the places of the texts
     * it holds would multiply the places of the next.
     */
    #searchedFor(self: unknown, name: string, needle: unknown): void {
        const value = this.#value
        if (
            value === null ||
            self !== value ||
            !SEARCHES.has(name) ||
            typeof needle !== 'string' ||
            needle.length === 0 ||
            needle.length > PART ||
            marked(needle) ||
            value.length > SHORTEST ||
            includes(value, needle)
        )
            return
        const held = this.#made.get(value) ?? []
        if (held.length > 0) {
            const key = `${[...held, needle].toSorted().join('\n')}\n${value.length}\n${value.slice(0, 1)}`
            if (needle.length > 1 || this.#chained.has(key)) return
            this.#chained.add(key)
        }
        const kept =
            value.lastIndexOf(END) >= needle.length
                ? [value, value.slice(needle.length)]
                : [value]
        for (const base of kept)
            for (const at of placesFor(base, needle))
                this.#searched.set(
                    base.slice(0, at) + needle + base.slice(at),
                    [...held, needle]
                )
    }

    /** A search the probe made values for and did not ask about: a chain longer than `ROUNDS`, or a round wider than `WIDEST`. */
    unfollowed(): void {
        this.#found?.add(UNFOLLOWED)
    }

    /** A member of `object` read by `key`: a character, when `object` is the value. */
    member(object: unknown, key: unknown): void {
        if (typeof object !== 'string' || !marked(object) || this.#alone) return
        if (!/^\d+$/u.test(String(key))) return
        if (Number(key) !== object.length - 1) this.#found?.add('value[index]')
        else if (object[object.length - 1] === END) {
            this.#unread()
            this.#last = true
        }
    }

    /**
     * Two values compared: the number the value parses to, its length, or its last character, with what. A number compared
     * with one text or number answers for one value only, so the names it gives (`1.25x` where it is `1.25`) are no words.
     */
    compared(left: unknown, right: unknown): void {
        const other = !this.#numeric
            ? null
            : isNumber(left)
              ? right
              : isNumber(right)
                ? left
                : null
        // The number against its own spelling (`n == value`), or one made of it, names nothing.
        if (
            (typeof other === 'number' || typeof other === 'string') &&
            !isNumber(Number(other))
        )
            this.#found?.add(`number(value)===${JSON.stringify(other)}`)
        const length = left === LENGTH ? right : right === LENGTH ? left : null
        if (typeof length === 'number' && length > SHORTEST)
            this.#found?.add(`value.length===${length}`)
        if ((left !== END && right !== END) || this.#alone) return
        // A character is compared with one character.
        const given = left === END ? right : left
        if (typeof given === 'string' && given.length !== 1) return
        this.#last = false
        this.#found?.add(
            `value[last]===${JSON.stringify(left === END ? right : left)}`
        )
    }

    /** A collection asked for one of `parts`. */
    looked(parts: readonly unknown[]): void {
        if (!this.#alone && parts.some((part) => part === END))
            this.#found?.add('value[last]')
    }

    /** The last character was read, and compared with nothing: what became of it is not known. */
    #unread(): void {
        if (this.#last) this.#found?.add('value[last]')
        this.#last = false
    }

    #watch(
        prototype: typeof String.prototype | RegExp,
        key: PropertyKey,
        descriptor: PropertyDescriptor
    ): void {
        const method: unknown = descriptor.value
        if (typeof method !== 'function') return
        const called = (self: unknown, parts: readonly unknown[]) => {
            const found = this.#depth === 0 ? this.#found : null
            this.#depth++
            try {
                if (found !== null && (marked(self) || parts.some(marked))) {
                    const read = readOf(self, key, parts)
                    if (read !== null) found.add(read)
                    if (typeof key === 'string')
                        this.#searchedFor(self, key, parts[0])
                }
                return Reflect.apply(method, self, parts)
            } finally {
                this.#depth--
            }
        }
        Reflect.defineProperty(prototype, key, {
            ...descriptor,
            value: function (this: unknown, ...parts: unknown[]): unknown {
                return called(this, parts)
            },
        })
    }
}

/** How a call reads the value; `null` when no finite word can answer it otherwise than another. */
function readOf(
    self: unknown,
    key: PropertyKey,
    parts: readonly unknown[]
): string | null {
    const name = typeof key === 'symbol' ? `[${key.description}]` : String(key)
    const [needle] = parts
    if (
        marked(self) &&
        SEARCHES.has(name) &&
        typeof needle === 'string' &&
        NEVER.test(needle)
    )
        return null
    const receiver = marked(self)
        ? `${String(self).startsWith('--') ? '--' : ''}value${String(self).endsWith('%') ? '%' : ''}`
        : self instanceof RegExp
          ? `/${self.source}/`
          : JSON.stringify(self)
    const given = parts.flatMap((part) =>
        typeof part === 'number' && !CUTS.has(name) ? [] : shown(part)
    )
    return `${receiver}.${name}(${given.join(',')})`
}

function shown(part: unknown): string {
    if (marked(part)) return 'value'
    if (part instanceof RegExp) return `/${part.source}/`
    return typeof part === 'function' ? 'function' : JSON.stringify(part)
}

/** How each functional root and variant of a design system not loaded yet reads a value, as far as nobody reviewed it. */
export async function valueReads(
    install: InstalledTailwind,
    load: () => Promise<OracleDesignSystem>
): Promise<ValueRead[]> {
    const calls = new CallWatch()
    instrumentModules(install.directory, await loadParser(), {
        compared: (left, right) => calls.compared(left, right),
        member: (object, key) => calls.member(object, key),
    })
    watchLookups((parts) => calls.looked(parts))
    const system = await load()
    return [...utilityReads(system, calls), ...variantReads(system, calls)]
}

/** Where `needle` goes into `value`: a character at every place, a longer text at the places a test of one looks. */
function placesFor(value: string, needle: string): number[] {
    if (needle.length === 1)
        return Array.from({ length: value.length + 1 }, (_, at) => at)
    const mark = value.lastIndexOf(END)
    return [...new Set([0, Math.min(1, value.length), mark, value.length])]
}

/**
 * Every value read by `ask` in a way nobody reviewed; `ask` throws at a value that is none, and what it read until then
 * counts. `VALUES` first, then, for `ROUNDS`, the values made of what it searched them for (`CallWatch.searched`).
 */
function readsOf(calls: CallWatch, ask: (value: string) => void): string[] {
    const found = calls.during(() => {
        const asked = new Set<string>()
        let round: readonly string[] = VALUES
        for (let at = 0; round.length > 0; at++) {
            // A search the probe does not follow is reported, not dropped.
            if (at > ROUNDS) {
                calls.unfollowed()
                break
            }
            for (const value of round) {
                asked.add(value)
                calls.asking(value)
                try {
                    ask(value)
                } catch {
                    // No value of the root.
                }
            }
            const next = calls.searched().filter((value) => !asked.has(value))
            if (next.length > WIDEST) calls.unfollowed()
            round = next.slice(0, WIDEST)
        }
    })
    return unreviewed(found)
}

function utilityReads(
    system: OracleDesignSystem,
    calls: CallWatch
): ValueRead[] {
    const prefix = system.theme.prefix ? `${system.theme.prefix}:` : ''
    const roots = new Set(system.utilities.keys('functional'))
    return [...roots].flatMap((root) => {
        // Watch what the utility reads, not what the parser reads of its spelling.
        const candidateOf = syntheticCandidatesOf(system, prefix, root)
        return system.utilities
            .get(root)
            .filter(({ kind }) => kind === 'functional')
            .flatMap(({ compileFn }) =>
                readsOf(calls, (value) => {
                    compileFn(candidateOf(value))
                }).map((read) => ({ root, read }))
            )
    })
}

/** The variants that take any word (`data-…`) have no list to miss one of. */
function variantReads(
    system: OracleDesignSystem,
    calls: CallWatch
): ValueRead[] {
    const { variants } = system
    return [...variants.keys()].flatMap((name) => {
        if (variants.kind(name) !== 'functional') return []
        const root = `${name}:`
        const apply = variants.get?.(name)?.applyFn
        if (typeof apply !== 'function')
            return [{ root, read: 'a release that shows no variant' }]
        const applied = (value: string) =>
            apply(neutralRule(), {
                kind: 'functional',
                root: name,
                value: { kind: 'named', value },
                modifier: null,
            })
        try {
            if (applied(MARK) !== null) return []
        } catch {
            // No value of the variant.
        }
        return readsOf(calls, applied).map((read) => ({ root, read }))
    })
}
