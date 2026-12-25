import { expect, test } from 'vitest'
import { candidatesOf } from '../oracle/candidate_shape.ts'
import { isRecord } from '../oracle/guards.ts'
import type { OracleDesignSystem } from '../oracle/installed.ts'
import { DesignSystemProbe } from '../oracle/probe.ts'

test('a named spelling parsed otherwise passes the prefilter', () => {
    const spellings = new Set([
        'tw:filter-inherit',
        'tw:filter-unset',
        'tw:filter-revert-layer',
    ])
    const named = (raw: string) => ({
        kind: 'named',
        fraction: null,
        value: raw.slice('tw:filter-'.length),
    })
    const parsed = (raw: string) => ({
        kind: 'functional',
        root: 'filter',
        raw,
        modifier: null,
        variants: [],
        important: false,
        value: spellings.has(raw)
            ? {
                  kind: 'arbitrary',
                  dataType: null,
                  value: raw.slice('tw:filter-'.length),
              }
            : named(raw),
    })
    const compiles = (candidate: unknown): boolean =>
        isRecord(candidate) &&
        typeof candidate['raw'] === 'string' &&
        spellings.has(candidate['raw']) &&
        isRecord(candidate['value']) &&
        candidate['value']['kind'] === 'arbitrary'
    const system: OracleDesignSystem = {
        utilities: {
            keys: () => ['filter'],
            get: () => [
                {
                    kind: 'functional',
                    compileFn: (candidate) =>
                        compiles(candidate) ? ['filter'] : undefined,
                },
            ],
        },
        variants: { keys: () => [], kind: () => 'static' },
        theme: {
            prefix: 'tw',
            entries: () => [],
            keysInNamespaces: () => [],
        },
        candidatesToCss: (names) =>
            names.map((name) =>
                compiles(parsed(name)) ? 'filter: inherit;' : null
            ),
        parseVariant: () => null,
        parseCandidate: (raw) => [
            { ...parsed(raw), value: named(raw) },
            parsed(raw),
        ],
    }
    const answer = new DesignSystemProbe(system).classes(
        [],
        [
            {
                roots: ['filter'],
                words: ['inherit', 'unset', 'revert-layer', 'unaccepted'],
                prefilter: true,
            },
        ]
    )
    expect(answer.names).toEqual([
        'filter-inherit',
        'filter-unset',
        'filter-revert-layer',
    ])
    const noReading = { ...system, parseCandidate: () => [] }
    expect(candidatesOf(noReading, 'tw:', 'filter')('fallback')).toEqual([
        parsed('tw:filter-fallback'),
    ])
})

test('an alternate functional reading is tested by its own registration', () => {
    const asked: string[] = []
    const accepted = 'filter-alt-good'
    const system: OracleDesignSystem = {
        utilities: {
            keys: () => ['filter', 'filter-alt'],
            get: (root) => [
                {
                    kind: 'functional',
                    compileFn: (candidate) =>
                        root === 'filter' &&
                        isRecord(candidate) &&
                        candidate['root'] === root &&
                        candidate['raw'] === accepted
                            ? ['filter']
                            : undefined,
                },
            ],
        },
        variants: { keys: () => [], kind: () => 'static' },
        theme: {
            prefix: null,
            entries: () => [],
            keysInNamespaces: () => [],
        },
        candidatesToCss: (names) => {
            asked.push(...names)
            return names.map((name) =>
                name === accepted ? 'filter: inherit;' : null
            )
        },
        parseVariant: () => null,
        parseCandidate: (raw) =>
            ['filter-alt', 'filter'].map((root) => ({
                kind: 'functional',
                root,
                raw,
                modifier: null,
                variants: [],
                important: false,
                value: {
                    kind: 'named',
                    value: raw.slice(root.length + 1),
                    fraction: null,
                },
            })),
    }
    const answer = new DesignSystemProbe(system).classes(
        [],
        [{ roots: ['filter-alt'], words: ['good', 'bad'], prefilter: true }]
    )
    expect(answer.names).toEqual([accepted])
    expect(asked).toEqual([accepted])
})
