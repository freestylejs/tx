/**
 * UTF-8 byte order without an encoder. UTF-8 is order-preserving over code
 * points, and `TextEncoder` encodes an unpaired surrogate as U+FFFD, so
 * comparing code points (unpaired surrogates read as U+FFFD) is exactly
 * comparing encoded bytes. `point >> 11 === 27` is the surrogate block.
 */
export function compareUtf8Bytes(left: string, right: string): number {
    let leftIndex = 0
    let rightIndex = 0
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
