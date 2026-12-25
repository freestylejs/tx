/**
 * The host packages TX supports, with their ranges: the facade's optional peers, one table that `tx
 * doctor` reports and a test holds equal to the facade's `peerDependencies`. Tailwind and Oxide are not rows: the
 * user-code host checks them by capability when it loads them (TX1402, TX1404, TX1405), and doctor reports that answer.
 */

/** A release version `major.minor.patch`, with an optional prerelease tag (`9.0.0-beta.1`). */
export class ReleaseVersion {
    readonly major: number
    readonly minor: number
    readonly patch: number
    readonly prerelease: string | null

    private constructor(
        major: number,
        minor: number,
        patch: number,
        prerelease: string | null
    ) {
        this.major = major
        this.minor = minor
        this.patch = patch
        this.prerelease = prerelease
    }

    /** The version of `text`, or `null` when it is not `x.y.z` with an optional `-tag` and `+build`. */
    static parse(text: string): ReleaseVersion | null {
        const match =
            /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u.exec(
                text.trim()
            )
        if (match === null) return null
        return new ReleaseVersion(
            Number(match[1]),
            Number(match[2]),
            Number(match[3]),
            match[4] ?? null
        )
    }

    /**
     * Negative, zero or positive as this version is below, equal to or above `other`. A prerelease is below its
     * release (`9.0.0-beta.1` < `9.0.0`); two prereleases of one release compare by their tags' text.
     */
    compare(other: ReleaseVersion): number {
        const numbers =
            this.major - other.major ||
            this.minor - other.minor ||
            this.patch - other.patch
        if (numbers !== 0) return numbers
        if (this.prerelease === other.prerelease) return 0
        if (this.prerelease === null) return 1
        if (other.prerelease === null) return -1
        return this.prerelease < other.prerelease ? -1 : 1
    }
}

/** A range of the table's form: `>=x.y.z`, optionally followed by `<x.y.z`. */
export class SupportRange {
    readonly text: string
    readonly #lowest: ReleaseVersion
    readonly #below: ReleaseVersion | null

    constructor(text: string) {
        const match = /^>=(\S+)(?:\s+<(\S+))?$/u.exec(text)
        const lowest = match === null ? null : ReleaseVersion.parse(match[1]!)
        const below =
            match?.[2] === undefined ? null : ReleaseVersion.parse(match[2])
        if (lowest === null || (match?.[2] !== undefined && below === null))
            throw new Error(
                `support range ${JSON.stringify(text)} is not ">=x.y.z" or ">=x.y.z <x.y.z"`
            )
        this.text = text
        this.#lowest = lowest
        this.#below = below
    }

    /**
     * Whether `version` is in the range. A version that is not `x.y.z` is not, and neither is a prerelease, as in npm's
     * ranges (the table has no prerelease bounds): `9.0.0-beta.1` is the next major, not `<9.0.0`.
     */
    includes(version: string): boolean {
        const parsed = ReleaseVersion.parse(version)
        if (parsed === null || parsed.prerelease !== null) return false
        return (
            parsed.compare(this.#lowest) >= 0 &&
            (this.#below === null || parsed.compare(this.#below) < 0)
        )
    }
}

/** One supported host package. */
export interface SupportedHost {
    readonly name: string
    readonly range: SupportRange
}

/** What doctor says of one host package: installed in the range, outside it, or not installed. */
export type SupportStatus = 'supported' | 'unsupported' | 'not installed'

/** The facade's optional peers, in the facade's order. */
export const SUPPORTED_HOSTS: readonly SupportedHost[] = [
    { name: 'vite', range: new SupportRange('>=8.0.0 <9.0.0') },
    { name: 'eslint', range: new SupportRange('>=9.0.0') },
    { name: 'webpack', range: new SupportRange('>=5.0.0 <6.0.0') },
    { name: 'next', range: new SupportRange('>=16.0.0 <17.0.0') },
]

/** The status of `host` at `version` (`null`: not installed). */
export function supportStatusOf(
    host: SupportedHost,
    version: string | null
): SupportStatus {
    if (version === null) return 'not installed'
    return host.range.includes(version) ? 'supported' : 'unsupported'
}
