/**
 * The Levenshtein distance between two names; with `max`, any number above `max` once the distance is sure to exceed it
 * (the length difference, or every cell of a row, is above it), so a far candidate costs little.
 */
export function editDistance(
    left: string,
    right: string,
    max = Number.POSITIVE_INFINITY
): number {
    if (Math.abs(left.length - right.length) > max) return max + 1
    let previous = Array.from({ length: right.length + 1 }, (_, index) => index)
    for (let row = 1; row <= left.length; row += 1) {
        const current = [row]
        let least = row
        for (let column = 1; column <= right.length; column += 1) {
            const cell = Math.min(
                previous[column]! + 1,
                current[column - 1]! + 1,
                previous[column - 1]! +
                    (left[row - 1] === right[column - 1] ? 0 : 1)
            )
            current[column] = cell
            if (cell < least) least = cell
        }
        // A row's least cell never decreases below: the distance is at least it.
        if (least > max) return max + 1
        previous = current
    }
    return previous[right.length]!
}

/** A candidate's rank, compared number by number; the least is the nearest. */
type Score = readonly [
    distance: number,
    edits: number,
    prefix: number,
    length: number,
    size: number,
]

function isLess(left: Score, right: Score): boolean {
    for (const [index, value] of left.entries()) {
        const other = right[index] ?? value
        if (value !== other) return value < other
    }
    return false
}

/** How many leading characters two names share. */
function commonPrefix(left: string, right: string): number {
    let length = 0
    while (length < left.length && left[length] === right[length]) length += 1
    return length
}

const digits = (name: string): string => name.replace(/\D/gu, '')

/**
 * Whether `candidate`, at this distance, is `name` without some stray characters: every edit deletes one, and no digit
 * goes, since a number with a digit less is another number (`p-4.` holds `p-4`; `bg-red-550` does not hold `bg-red-50`).
 */
const onlyDeletes = (
    name: string,
    candidate: string,
    distance: number
): boolean =>
    distance === name.length - candidate.length &&
    digits(name) === digits(candidate)

/**
 * The candidate nearest to `name` by edit distance, if it is close. A tie goes to the candidate that only deletes stray
 * characters (`p-4.` suggests `p-4`, not `p-40`), then the longer shared prefix, then the closer length (`bg-red-550`
 * suggests `bg-red-500`, not `bg-red-50` or `bg-red-950`), then the shorter, then the earlier candidate.
 */
export function nearestName(
    name: string,
    candidates: Iterable<string>
): string | undefined {
    let best: string | undefined
    let bestScore: Score = [Math.max(2, name.length / 3), 0, 0, 0, 0]
    for (const candidate of candidates) {
        // Exact up to the bound; a farther candidate is skipped either way.
        const distance = editDistance(name, candidate, bestScore[0])
        if (distance > bestScore[0]) continue
        const score: Score = [
            distance,
            onlyDeletes(name, candidate, distance) ? 0 : 1,
            -commonPrefix(name, candidate),
            Math.abs(candidate.length - name.length),
            candidate.length,
        ]
        if (best === undefined || isLess(score, bestScore)) {
            best = candidate
            bestScore = score
        }
    }
    return best
}
