/**
 * UTF-8 byte order, the one order of every sorted list TX writes. UTF-8
 * preserves code point order, and an unpaired surrogate encodes as U+FFFD,
 * so comparing code points (unpaired surrogates read as U+FFFD) is exactly
 * comparing encoded bytes. `point >> 11 === 27` is the surrogate block.
 */
export function compareUtf8(left: string, right: string): number {
    if (left === right) return 0
    const limit = left.length < right.length ? left.length : right.length
    let index = 0
    while (index < limit) {
        const leftUnit = left.charCodeAt(index)
        const rightUnit = right.charCodeAt(index)
        if (leftUnit === rightUnit) {
            if (leftUnit >= 0xd800 && leftUnit <= 0xdfff) break
            index += 1
            continue
        }
        if (leftUnit < 0xd800 && rightUnit < 0xd800)
            return leftUnit < rightUnit ? -1 : 1
        break
    }
    if (index === limit) return left.length < right.length ? -1 : 1
    let leftIndex = index
    let rightIndex = index
    while (leftIndex < left.length && rightIndex < right.length) {
        const leftPoint = left.codePointAt(leftIndex)!
        const rightPoint = right.codePointAt(rightIndex)!
        const leftValue = leftPoint >> 11 === 27 ? 0xfffd : leftPoint
        const rightValue = rightPoint >> 11 === 27 ? 0xfffd : rightPoint
        if (leftValue !== rightValue) return leftValue < rightValue ? -1 : 1
        leftIndex += leftValue > 0xffff ? 2 : 1
        rightIndex += rightValue > 0xffff ? 2 : 1
    }
    if (leftIndex < left.length) return 1
    if (rightIndex < right.length) return -1
    return 0
}

function hasSurrogateUnit(value: string): boolean {
    for (let index = 0; index < value.length; index += 1) {
        const unit = value.charCodeAt(index)
        if (unit >= 0xd800 && unit <= 0xdfff) return true
    }
    return false
}

/** The distinct values in UTF-8 byte order. */
export function sortedUniqueUtf8(values: Iterable<string>): string[] {
    // Zero or one value is already sorted and unique.
    if (Array.isArray(values) && values.length < 2) return values.slice()
    if (values instanceof Set && values.size < 2) return [...values]
    const unique = values instanceof Set ? [...values] : [...new Set(values)]
    // Without surrogate code units, UTF-16 unit order is code point order,
    // which is UTF-8 byte order, so the native comparison is exact.
    return unique.some(hasSurrogateUnit)
        ? unique.sort(compareUtf8)
        : unique.sort()
}

/** The values of every group, first occurrence first. */
export function stableExactUnion(
    ...groups: readonly (readonly string[])[]
): string[] {
    const seen = new Set<string>()
    const result: string[] = []
    for (const group of groups)
        for (const value of group) {
            if (seen.has(value)) continue
            seen.add(value)
            result.push(value)
        }
    return result
}
