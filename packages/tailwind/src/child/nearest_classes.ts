import {
    authoringKeyName,
    type ClassFact,
    type Knowledge,
    type NearestClass,
    nearestName,
    segment,
} from '@tailwind-x/model'

/** What the state says about a spelling a suggestion would name. */
export interface SpellingProbe {
    /** The fact of a base (with its theme prefix and modifier), or `null` when it emits no CSS. */
    fact(base: string): ClassFact | null
    /** Whether a whole candidate, with its variants and its important mark, emits CSS. */
    emits(candidate: string): boolean
}

/** A candidate cut at the parts a suggestion keeps where the author wrote them. */
interface Spelling {
    /** The theme prefix and the variants, with their colons. */
    readonly lead: string
    /** The theme prefix with its colon, or nothing. */
    readonly prefix: string
    readonly before: '!' | ''
    /** The utility, with its modifier. */
    readonly utility: string
    /** `/` and the modifier, or nothing. */
    readonly modifier: string
    readonly after: '!' | ''
}

function spellingOf(candidate: string, prefix: string): Spelling {
    const segments = segment(candidate, ':')
    const last = segments.at(-1) ?? ''
    const before = last.startsWith('!') ? '!' : ''
    const after = before === '' && last.endsWith('!') ? '!' : ''
    const utility = last.slice(before.length, last.length - after.length)
    const [stem = ''] = segment(utility, '/')
    return {
        lead: candidate.slice(0, candidate.length - last.length),
        prefix,
        before,
        utility,
        modifier: utility.slice(stem.length),
        after,
    }
}

/**
 * The classes nearest to one that emits no CSS (TX1202). A suggestion is the author's spelling with its base corrected:
 * the theme prefix, the variants, the modifier and the important mark stay where they are written. The bases come from
 * the catalogue classes of the same root, and each suggestion is compiled before it is given, so it is a class of the
 * key it names.
 */
export class NearestClasses {
    readonly #knowledge: Knowledge
    readonly #probe: SpellingProbe
    /** Catalogue names by family (`bg-`), then by key, without the theme prefix, in catalogue order; filtered once each. */
    readonly #families = new Map<
        string,
        ReadonlyMap<string, readonly string[]>
    >()

    constructor(knowledge: Knowledge, probe: SpellingProbe) {
        this.#knowledge = knowledge
        this.#probe = probe
    }

    /** At most one class per key, the nearest of all first. `root` is the functional root Tailwind parsed, if any. */
    of(
        candidate: string,
        root: string | null,
        themePrefix: string | null
    ): NearestClass[] {
        const spelling = spellingOf(
            candidate,
            themePrefix === null ? '' : `${themePrefix}:`
        )
        const family = `${root ?? spelling.utility.split('-')[0]}-`
        const found = new Map<string, NearestClass>()
        for (const names of this.#family(spelling.prefix, family).values()) {
            const utility = nearestName(
                spelling.utility,
                corrections(names, spelling)
            )
            if (utility === undefined) continue
            const nearest = this.#verified(spelling, utility)
            if (nearest !== null) found.set(utility, nearest)
        }
        const first = nearestName(spelling.utility, found.keys())
        return [...found]
            .sort(([left], [right]) =>
                left === first ? -1 : right === first ? 1 : 0
            )
            .map(([, nearest]) => nearest)
    }

    /** The corrected spelling and its key; `null` when it does not compile either. */
    #verified(spelling: Spelling, utility: string): NearestClass | null {
        const fact = this.#probe.fact(`${spelling.prefix}${utility}`)
        const candidate = `${spelling.lead}${spelling.before}${utility}${spelling.after}`
        return fact !== null && this.#probe.emits(candidate)
            ? { candidate, key: authoringKeyName(fact.key) }
            : null
    }

    #family(
        prefix: string,
        family: string
    ): ReadonlyMap<string, readonly string[]> {
        const known = this.#families.get(family)
        if (known !== undefined) return known
        const byKey = new Map<string, string[]>()
        for (const name of this.#knowledge.candidates) {
            if (!name.startsWith(`${prefix}${family}`)) continue
            const fact = this.#knowledge.fact(name)
            if (fact === undefined) continue
            const key = authoringKeyName(fact.key)
            const names = byKey.get(key)
            const bare = name.slice(prefix.length)
            if (names === undefined) byKey.set(key, [bare])
            else names.push(bare)
        }
        this.#families.set(family, byKey)
        return byKey
    }
}

/** The names under the author's modifier; a name that holds its own (`w-1/2`) stands as it is. */
const corrections = (
    names: readonly string[],
    spelling: Spelling
): readonly string[] =>
    (spelling.modifier === ''
        ? names
        : names.map((name) =>
              name.includes('/') ? name : `${name}${spelling.modifier}`
          )
    ).filter((name) => name !== spelling.utility)
