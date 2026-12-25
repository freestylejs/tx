/**
 * What the registered utilities compare a candidate's value with. A name that only a compile makes (a table it flattens on
 * the way, `[family, finish].join('-') === value`) is held by nothing once the compile is over; asked about a value no class
 * has, Tailwind still compares that value with each of them.
 */
import { instrumentModules } from './instrumented.ts'
import type { InstalledTailwind, OracleDesignSystem } from './installed.ts'
import { namesOf, watchLookups } from './lookups.ts'
import { UNDEFINED_WORD } from './variant_probe.ts'
import { loadParser } from './words.ts'

/**
 * What `#question` is while the short questions are asked. Tailwind reads a named value only when it is made of
 * `[a-zA-Z0-9_.%-]`, so a short question holds no mark of its own: it is told by being one, while they are asked.
 */
const SHORT = 'the short questions'

/** The longest short question: a name's length, tested before it is compared (`value.length === 9`), is at most this. */
const LONGEST_NAME = 32

/** What every short question begins: each is as much of it as its length. */
const SHORT_WORD = 'qz'.repeat(LONGEST_NAME / 2)

/**
 * Questions of every length up to `LONGEST_NAME`: a test of the length lets the one of its length through to what it is
 * compared with, alone or joined to a beginning or an end (`filter-${value}`).
 */
const SHORT_QUESTIONS: readonly string[] = Array.from(
    { length: LONGEST_NAME },
    (_, at) => SHORT_WORD.slice(0, at + 1)
)

/**
 * A short question in a text, between characters no name runs on with (`filter-qzq`, `--qz`). A pattern, not a `Set`: the
 * lookups watched (`watchLookups`) are `Set.prototype.has` too.
 */
const SHORT_IN = /(?<![A-Za-z0-9])q(?:zq)*z?(?![A-Za-z0-9])/u

/** Whether `text` holds a short question. Most texts hold no `q`, and the test of that is cheap. */
const holdsShort = (text: string): boolean =>
    text.includes('q') && SHORT_IN.test(text)

/** What stands before and after the short question in a text: `filter-` and nothing in `filter-qzq`. */
interface ShortPlace {
    readonly shown: string
    readonly start: string
    readonly end: string
}

function shortPlace(shown: string): ShortPlace | null {
    const found = SHORT_IN.exec(shown)
    return found === null
        ? null
        : {
              shown,
              start: shown.slice(0, found.index),
              end: shown.slice(found.index + found[0].length),
          }
}

/** The value that would have been looked up as `text` where the short question stood at `place`: what is in its stead. */
export function* shortValuesOf(
    { start, end }: ShortPlace,
    text: string
): Iterable<string> {
    if (
        text.length > start.length + end.length &&
        text.startsWith(start) &&
        text.endsWith(end)
    )
        yield text.slice(start.length, text.length - end.length)
}

/** The values asked about: a name; one with a point in it, which Tailwind spells `_` in a theme's key; and a percentage. */
const QUESTIONS: readonly string[] = [
    UNDEFINED_WORD,
    `${UNDEFINED_WORD}.${UNDEFINED_WORD}`,
    `${UNDEFINED_WORD}%`,
]

/**
 * The values that would have been looked up as `text` where `question` was as `shown`: joined to a beginning or an end
 * (`--filter-` and the value), repeated, or with its point written otherwise.
 */
export function* valuesOf(
    question: string,
    shown: string,
    text: string
): Iterable<string> {
    const given = question.split(UNDEFINED_WORD)
    const parts = shown.split(UNDEFINED_WORD)
    const start = parts.at(0) ?? ''
    const end = parts.at(-1) ?? ''
    if (
        parts.length < 2 ||
        text.length <= start.length + end.length ||
        !text.startsWith(start) ||
        !text.endsWith(end)
    )
        return
    const part = text.slice(start.length, text.length - end.length)
    const whole = (value: string) =>
        (given.at(0) ?? '') + value + (given.at(-1) ?? '')
    if (given.length === 2) {
        const slots = parts.length - 1
        const fixed = parts.reduce((sum, piece) => sum + piece.length, 0)
        const length = (text.length - fixed) / slots
        if (length <= 0 || !Number.isInteger(length)) return
        const value = part.slice(0, length)
        if (parts.join(value) === text) yield whole(value)
        return
    }
    if (parts.length !== given.length) return
    const point = given[1] ?? ''
    const written = parts[1] ?? ''
    if (written !== '') yield whole(part.split(written).join(point))
    for (let at = 1; at < part.length; at++)
        if (part.startsWith(written, at))
            yield whole(
                part.slice(0, at) + point + part.slice(at + written.length)
            )
}

/** Records the texts an unknown value is looked up among or compared with. */
export class AskedWords {
    readonly #words = new Set<string>()
    /** The value Tailwind is asked about now; `SHORT` while the short questions are. */
    #question: string | null = null
    /** Where the short question was in the text last compared or looked up. */
    #place: ShortPlace | null = null
    /**
     * How many of each collection's texts were read for each text around a short question (`#unread`); a dictionary, as
     * `Set`s are watched.
     */
    readonly #read = new WeakMap<WeakKey, Record<string, number>>()

    private constructor() {}

    /** Watches the modules of `install`, which nothing has loaded yet. */
    static async watch(install: InstalledTailwind): Promise<AskedWords> {
        const words = new AskedWords()
        instrumentModules(install.directory, await loadParser(), {
            compared(left, right) {
                if (words.#asked(left)) words.#add(left, right)
                else if (words.#asked(right)) words.#add(right, left)
            },
            member(object, key) {
                if (words.#asked(key))
                    for (const name of namesOf(object)) words.#add(key, name)
            },
        })
        watchLookups((parts, held, collection) => {
            const shown = parts.find((part) => words.#asked(part))
            if (words.#question === null || shown === undefined) return
            const skip = words.#unread(shown, collection)
            if (skip === null) return
            let at = 0
            for (const text of held()) if (at++ >= skip) words.#add(shown, text)
        })
        return words
    }

    /** Asks every functional root and variant of `system` for values it has not; every text a value was compared with. */
    ask(system: OracleDesignSystem): ReadonlySet<string> {
        for (const question of QUESTIONS)
            this.#askAll(system, question, [question])
        return this.#words
    }

    /**
     * Asks the same for the short values of every length too, once what the load holds has been read: Tailwind keeps each
     * candidate it parsed, and the strings of the short ones are no words of its own.
     */
    askShort(system: OracleDesignSystem): ReadonlySet<string> {
        this.#askAll(system, SHORT, SHORT_QUESTIONS)
        return this.#words
    }

    #askAll(
        system: OracleDesignSystem,
        question: string,
        asking: readonly string[]
    ): void {
        const { utilities, variants, theme } = system
        const prefix = theme.prefix ? `${theme.prefix}:` : ''
        const segments = [...variants.keys()].filter(
            (name) => variants.kind(name) !== 'static'
        )
        const candidates = [
            ...[...utilities.keys('functional')].flatMap((root) => [
                `${prefix}${root}`,
                ...asking.map((one) => `${prefix}${root}-${one}`),
            ]),
            ...segments.flatMap((name) =>
                asking.flatMap((one) => [
                    `${prefix}${name}-${one}:[color:red]`,
                    `${prefix}${name}${one}:[color:red]`,
                ])
            ),
        ]
        this.#question = question
        try {
            system.candidatesToCss(candidates)
        } finally {
            this.#question = null
        }
    }

    /** Whether `value` is the value asked about now, or a text made of it. */
    #asked(value: unknown): value is string {
        return (
            typeof value === 'string' &&
            (this.#question === SHORT
                ? holdsShort(value)
                : value.includes(UNDEFINED_WORD))
        )
    }

    /** `text` is what `shown`, the value asked about or a text made of it, was compared with or looked up among. */
    #add(shown: string, text: unknown): void {
        const question = this.#question
        if (question === null || typeof text !== 'string' || this.#asked(text))
            return
        this.#words.add(text)
        for (const value of question === SHORT
            ? this.#shortValues(shown, text)
            : valuesOf(question, shown, text))
            this.#words.add(value)
    }

    /**
     * How many texts of `collection` a lookup of `shown` need not read again, or `null` when it holds none it was not read
     * for. A short question's value is what stands in its place whatever its length, so for each text around the question
     * a collection is read once, and after that only what was added to it since: Tailwind looks each candidate up in
     * caches of thousands, and a table filled on its first miss is read again once it is filled. A collection of no size
     * (an object's names) is read whole each time.
     */
    #unread(shown: string, collection: unknown): number | null {
        const size =
            collection instanceof Map || collection instanceof Set
                ? collection.size
                : Array.isArray(collection)
                  ? collection.length
                  : null
        if (
            this.#question !== SHORT ||
            size === null ||
            typeof collection !== 'object' ||
            collection === null
        )
            return 0
        const place = shortPlace(shown)
        if (place === null) return 0
        const key = `${place.start}\0${place.end}`
        let read = this.#read.get(collection)
        if (read === undefined) {
            read = Object.create(null) as Record<string, number>
            this.#read.set(collection, read)
        }
        const before = read[key] ?? 0
        read[key] = size
        // A collection that lost texts is read whole: what was read may stand anywhere in it now.
        return before === size ? null : before < size ? before : 0
    }

    /** `shortValuesOf`, the place of the question in `shown` found once for the texts it is compared with in a row. */
    #shortValues(shown: string, text: string): Iterable<string> {
        if (this.#place?.shown !== shown) this.#place = shortPlace(shown)
        return this.#place === null ? [] : shortValuesOf(this.#place, text)
    }
}
