// The 480-combination generator shared by the runtime identity-cache
// differential and the compiler's static-fold differential: 60
// deterministic calls over three boolean conditions, 8 combinations each.
// The forms are the ones the compiler folds: a static handle, `c && a`,
// `c ? a : b` and the normalized `(c && a) || b`.

export const COMBINATION_CONDITIONS = 3
export const COMBINATION_HANDLES = 6
export const COMBINATION_CALLS = 60
export const COMBINATION_COMBINATIONS = 1 << COMBINATION_CONDITIONS
export const COMBINATION_TOTAL = COMBINATION_CALLS * COMBINATION_COMBINATIONS

export type CombinationOperand =
    | { readonly kind: 'style'; readonly handle: number }
    | {
          readonly kind: 'and'
          readonly condition: number
          readonly handle: number
      }
    | {
          readonly kind: 'ternary'
          readonly condition: number
          readonly handle: number
          readonly other: number
      }
    | {
          readonly kind: 'orAnd'
          readonly condition: number
          readonly handle: number
          readonly fallback: number
      }

export interface CombinationCall {
    readonly method: 'className' | 'props'
    readonly operands: readonly CombinationOperand[]
}

/** The same calls on every machine and in both tests: a fixed LCG seed. */
function combinationRandom(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        return state
    }
}

export function generateCombinationCalls(
    count = COMBINATION_CALLS,
    conditions = COMBINATION_CONDITIONS,
    handles = COMBINATION_HANDLES
): readonly CombinationCall[] {
    const next = combinationRandom(0x5eed5eed)
    const calls: CombinationCall[] = []
    for (let call = 0; call < count; call += 1) {
        const operands: CombinationOperand[] = []
        const width = 3 + (next() % 3)
        let assigned = 0
        for (let index = 0; index < width; index += 1) {
            // Exactly one conditional per condition keeps every call at
            // 2^conditions combinations (480 = 60 x 8).
            const conditional =
                assigned < conditions &&
                (width - index <= conditions - assigned || next() % 2 === 0)
            if (!conditional) {
                operands.push({ kind: 'style', handle: next() % handles })
                continue
            }
            const condition = assigned++
            const handle = next() % handles
            const form = next() % 3
            if (form === 0) operands.push({ kind: 'and', condition, handle })
            else if (form === 1)
                operands.push({
                    kind: 'ternary',
                    condition,
                    handle,
                    other: next() % handles,
                })
            else
                operands.push({
                    kind: 'orAnd',
                    condition,
                    handle,
                    fallback: next() % handles,
                })
        }
        calls.push({
            method: call % 2 === 0 ? 'className' : 'props',
            operands,
        })
    }
    return calls
}

/** One operand's value for a condition assignment (`bits` names truthiness). */
export function combinationOperandValue<T>(
    operand: CombinationOperand,
    bits: number,
    handles: readonly T[]
): T | false {
    const truthy = (condition: number) => ((bits >> condition) & 1) === 1
    switch (operand.kind) {
        case 'style':
            return handles[operand.handle]!
        case 'and':
            return truthy(operand.condition) ? handles[operand.handle]! : false
        case 'ternary':
            return truthy(operand.condition)
                ? handles[operand.handle]!
                : handles[operand.other]!
        case 'orAnd':
            return truthy(operand.condition)
                ? handles[operand.handle]!
                : handles[operand.fallback]!
    }
}
