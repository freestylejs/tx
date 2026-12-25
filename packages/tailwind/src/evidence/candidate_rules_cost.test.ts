import assert from 'node:assert/strict'
import { describe, test, vi } from 'vitest'
import { loadEdgeWithCompiler } from '../__tests__/edges.ts'
import type * as ClassTokens from './class_tokens.ts'
import { candidateRulesFromCss } from './candidate_rules.ts'

// The cost of `rules` does not grow with the query sheet (session reference F): a printed sheet is indexed once, so a
// candidate's slice reads only its own rules. The work is counted, not timed: every selector tokenization.
const tokenized = vi.hoisted(() => ({ count: 0 }))

vi.mock('./class_tokens.ts', async (importOriginal) => {
    const actual = await importOriginal<typeof ClassTokens>()
    return {
        classTokens: (selector: string) => {
            tokenized.count += 1
            return actual.classTokens(selector)
        },
        holdsClass: (selector: string, name: string) => {
            tokenized.count += 1
            return actual.holdsClass(selector, name)
        },
    }
})

/** The slices of `candidates` from `css`, and the selector tokenizations they took. */
function measure(
    css: string,
    candidates: readonly string[]
): {
    readonly rules: Readonly<Record<string, string | null>>
    readonly tokenized: number
} {
    tokenized.count = 0
    const rules = candidateRulesFromCss(css, candidates)
    return { rules, tokenized: tokenized.count }
}

describe.each(['4.0.0', '4.3.5'] as const)(
    'rules slicing cost on Tailwind %s',
    (edge) => {
        test('slicing every earlier candidate as well reads no selector again', async () => {
            const { ds, compile } = await loadEdgeWithCompiler(edge)
            const catalogue = ds
                .getClassList()
                .map(([name]) => name)
                .slice(0, 400)
            const css = (await compile()).build([...catalogue])
            const batch = catalogue.slice(-20)
            const alone = measure(css, batch)
            const withEarlier = measure(css, catalogue)
            assert.ok(
                batch.every((candidate) => alone.rules[candidate] !== null)
            )
            for (const candidate of batch)
                assert.equal(
                    withEarlier.rules[candidate],
                    alone.rules[candidate]
                )
            // Slicing the earlier candidates from the same sheet as well adds no selector reads.
            assert.equal(withEarlier.tokenized, alone.tokenized)
        })
    }
)
