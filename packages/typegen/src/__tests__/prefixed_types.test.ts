/**
 * Types under a theme prefix (`prefix(tw)`), from the recorded summaries with every class and probe written after it:
 * the prefix is part of a class's name and no variant, so a finite spelling is checked as without one, and the forms
 * (values, modifiers, arbitrary values, important, variants) are written after it.
 */
import type { CatalogueSummary } from '@tailwind-x/model'
import { describe, expect, test } from 'vitest'
import { Typegen } from '../index.ts'
import {
    EDGES,
    type Edge,
    recordedAnswers,
    referenceTheme,
    summaryOf,
} from './support/fixtures.ts'
import { typeCheck } from './support/type_check.ts'

const LEAD = 'tw:'

function prefixed(summary: CatalogueSummary): CatalogueSummary {
    const named = <Named extends { readonly name: string }>(item: Named) => ({
        ...item,
        name: `${LEAD}${item.name}`,
    })
    return {
        ...summary,
        digest: `${summary.digest}-tw`,
        prefix: 'tw',
        classes: summary.classes.map(named),
        examples: summary.examples.map(named),
    }
}

function typesOf(edge: Edge) {
    const typegen = new Typegen()
    const answers = recordedAnswers(edge)
    const summary = prefixed(summaryOf(edge))
    const plan = typegen.plan(summary, referenceTheme(edge))
    const bare = (candidate: string) => candidate.slice(LEAD.length)
    const catalogue = typegen.catalogue(
        summary,
        {
            key: (candidate) => answers.key(bare(candidate)),
            admission: (candidate) => answers.admission(bare(candidate)),
            variable: (candidate) => answers.variable(bare(candidate)),
            token: (candidate) => answers.token(bare(candidate)),
        },
        referenceTheme(edge)
    )
    return {
        plan,
        files: [
            ...catalogue.files,
            ...typegen.entries({
                defaultEntry: 'app',
                entries: [{ id: 'app', catalogue }],
            }),
        ],
    }
}

const ACCEPTED = `import { tx } from '@tailwind-x/core'
export const styles = [
    tx.style({ borderRadius: 'tw:rounded-md', padding: 'tw:p-4' }),
    tx.style({ borderRadius: 'tw:rounded', filter: 'tw:filter-none' }),
    tx.style({ padding: 'tw:p-13', width: 'tw:w-3/7', margin: 'tw:-m-13' }),
    tx.style({ padding: ['tw:p-[3px]', 'tw:p-(--gap)'] }),
    tx.style({ fontSize: 'tw:text-sm/7', boxShadow: 'tw:shadow/50' }),
    tx.style({ padding: ['tw:p-4!', 'tw:!p-4', 'tw:md:hover:p-4'] }),
    tx.style({ padding: 'tw:[padding-top:3px]' }),
]
`

/** One write per line, each an error. */
const REJECTED: readonly string[] = [
    "borderRadius: 'tw:rounded-typo'",
    "padding: 'tw:rounded-md'",
    "borderRadius: 'rounded-md'",
    "padding: 'p-4'",
    "padding: 'p-13'",
    "padding: 'md:p-4'",
    "padding: 'p-[3px]'",
    "filter: 'tw:filter-non'",
]

describe.each(EDGES)('Tailwind %s', (edge) => {
    test('every probe is a class of the prefixed state', () => {
        const { plan } = typesOf(edge)
        expect(plan.filter((candidate) => !candidate.startsWith(LEAD))).toEqual(
            []
        )
    })

    test('the prefixed spellings are accepted; a typo, a wrong key and an unprefixed class are not', () => {
        const { diagnostics } = typeCheck(typesOf(edge).files, {
            'accepted.ts': ACCEPTED,
            'rejected.ts': `import { tx } from '@tailwind-x/core'\n${REJECTED.map((write) => `// @ts-expect-error\ntx.style({ ${write} })`).join('\n')}\n`,
        })
        expect(diagnostics).toEqual([])
    }, 120_000)
})
