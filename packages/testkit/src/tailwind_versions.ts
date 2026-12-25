/** Which Tailwind releases the universe canary checks (`scripts/universe-canary.mjs`). */

const STABLE = /^4\.(\d+)\.(\d+)$/u

/** What the repository says of Tailwind's releases. */
export interface KnownReleases {
    /** The releases the canary has found offered = accepted on (`CHECKED_TAILWIND`). */
    readonly checked: readonly string[]
    /** The releases the repository pins. */
    readonly pinned: readonly string[]
}

/**
 * Of the stable 4.x releases `published`, in version order: every one that is not checked yet, the newest patch of every
 * minor and the pinned ones. A release stays until its run passed and a commit says so, however long ago it came out; a
 * new patch of an old minor is a release as any other, as a user who pins one gets it. The checked ones that stay stand
 * for the others when TX changes.
 */
export function versionsToCheck(
    published: readonly string[],
    { checked, pinned }: KnownReleases
): string[] {
    const missing = [...checked, ...pinned].filter(
        (version) => !published.includes(version)
    )
    if (missing.length > 0)
        throw new Error(
            `the registry names no tailwindcss ${missing.join(', ')}: its answer is incomplete`
        )
    const newest = new Map<number, number>()
    for (const { minor, patch } of published.flatMap(stable))
        newest.set(minor, Math.max(newest.get(minor) ?? patch, patch))
    const known = new Set(checked)
    const always = new Set([
        ...pinned,
        ...[...newest].map(([minor, patch]) => `4.${minor}.${patch}`),
    ])
    return published
        .flatMap(stable)
        .filter(({ version }) => always.has(version) || !known.has(version))
        .sort((a, b) => a.minor - b.minor || a.patch - b.patch)
        .map(({ version }) => version)
}

/** The registry's answer (`npm view tailwindcss versions --json`), checked. */
export function publishedVersions(answer: unknown): string[] {
    if (!Array.isArray(answer) || !answer.every(isString))
        throw new Error('the registry gave no list of tailwindcss releases')
    return answer
}

const isString = (value: unknown): value is string => typeof value === 'string'

interface StableRelease {
    readonly version: string
    readonly minor: number
    readonly patch: number
}

/** `version` as a stable 4.x release, or nothing. */
function stable(version: string): StableRelease[] {
    const match = STABLE.exec(version)
    return match === null
        ? []
        : [{ version, minor: Number(match[1]), patch: Number(match[2]) }]
}
