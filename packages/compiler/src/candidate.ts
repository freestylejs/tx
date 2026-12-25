/**
 * A literal written at a variant path: `$md: { padding: "hover:p-4" }` →
 * `md:hover:p-4`. Under a theme prefix the literal is Tailwind's own spelling
 * (`tw:hover:p-4`) and the prefix stays first (`tw:md:hover:p-4`); a literal
 * without it is composed as written, and its facts say it lacks the prefix.
 */
export function writtenCandidate(
    path: readonly string[],
    literal: string,
    prefix: string | null
): string {
    const variants = path.map((name) => `${name}:`).join('')
    if (prefix !== null && literal.startsWith(`${prefix}:`))
        return `${prefix}:${variants}${literal.slice(prefix.length + 1)}`
    return `${variants}${literal}`
}

/** The literal that makes `candidate` at the variant path: the inverse of `writtenCandidate`. */
export function literalOf(
    path: readonly string[],
    candidate: string,
    prefix: string | null
): string {
    const lead =
        prefix !== null && candidate.startsWith(`${prefix}:`)
            ? `${prefix}:`
            : ''
    const variants = path.map((name) => `${name}:`).join('')
    return `${lead}${candidate.slice(lead.length + variants.length)}`
}
