/**
 * The one exemption from the finite obligation: an auxiliary theme companion. `--text-sm--line-height` belongs to the
 * theme value `--text-sm`, and Tailwind keeps it out of its namespace keys, although a class spelled with it prints CSS.
 * A name counts as a companion only when the companion itself is what the theme holds; a value Tailwind merely stopped
 * listing in a namespace stays an obligation.
 */

export interface ThemeKeys {
    /** Every raw theme key. */
    readonly keys: ReadonlySet<string>
    /** What Tailwind enumerates in a namespace (`--text` gives `sm`, never `sm--line-height`). */
    readonly enumerated: (namespace: string) => readonly string[]
}

/** The companion values of a theme (`sm--line-height`): what may follow a root without being an obligation. */
export function companionValues(theme: ThemeKeys): Set<string> {
    const companions = new Set<string>()
    for (const key of theme.keys) {
        const at = key.indexOf('--', 2)
        if (at < 0) continue
        const owner = key.slice(0, at)
        if (!theme.keys.has(owner)) continue
        // `--text-sm` is `sm` in `--text`; a name with several dashes can be a value of each shorter namespace.
        for (
            let dash = owner.lastIndexOf('-');
            dash > 2;
            dash = owner.lastIndexOf('-', dash - 1)
        ) {
            const namespace = owner.slice(0, dash)
            const value = key.slice(dash + 1)
            if (!theme.enumerated(namespace).includes(value))
                companions.add(value)
        }
    }
    return companions
}
