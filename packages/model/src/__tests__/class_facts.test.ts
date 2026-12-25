import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import type { Declaration } from '../knowledge/declarations.ts'
import {
    type ClassFact,
    type FactDeclaration,
    MergeFactMemo,
    mergeFacts,
} from '../knowledge/class_facts.ts'
import { rankUnsafeFlag } from '../knowledge/certification.ts'
import { graphOf } from '../knowledge/level_one.ts'

const source: Declaration = Object.freeze({
    property: 'color',
    value: 'red',
    important: false,
    target: '',
    foreign: false,
    insideAtRule: false,
    condition: '',
    unconditional: true,
})

function classFact(
    candidate: string,
    declarations: readonly FactDeclaration[],
    cells: ClassFact['cells'],
    variables: ClassFact['variables'],
    important: ClassFact['important']
): ClassFact {
    return {
        candidate,
        key: { kind: 'utilities', reason: 'marker' },
        important,
        target: '',
        properties: ['color'],
        declarations,
        omitted: [],
        cells,
        variables,
    }
}

function factDeclaration(condition = ''): FactDeclaration {
    return {
        property: 'color',
        value: 'red',
        important: false,
        target: '',
        condition,
        link: false,
        cells: [],
        readers: [],
    }
}

function mergeInput(kept: readonly Declaration[]) {
    return {
        declarations: kept,
        certifiedDefaults: new Set<Declaration>(),
        kept,
        important: false,
    }
}

describe('class fact rank-scope proof', () => {
    test('mergeFacts records safe and unsafe proofs with their declaration arrays', () => {
        const graph = graphOf([])
        const scope = {
            keyFacts: graph,
            mergeFacts: graph,
            mergeMemo: new MergeFactMemo(graph),
        }

        const safe = mergeFacts(mergeInput([source]), scope)
        const safeFact = classFact(
            'safe',
            safe.declarations,
            safe.cells,
            safe.variables,
            safe.important
        )
        Object.defineProperty(safe.declarations[0]!, 'target', {
            configurable: true,
            get() {
                throw new Error('safe rank proof was recomputed')
            },
        })
        assert.equal(rankUnsafeFlag(safeFact), 0)

        const nested = Object.freeze({
            ...source,
            condition: '&:hover',
            unconditional: false,
        })
        const unsafe = mergeFacts(mergeInput([nested]), scope)
        const unsafeFact = classFact(
            'unsafe',
            unsafe.declarations,
            unsafe.cells,
            unsafe.variables,
            unsafe.important
        )
        Object.defineProperty(unsafe.declarations[0]!, 'condition', {
            configurable: true,
            get() {
                throw new Error('unsafe rank proof was recomputed')
            },
        })
        assert.notEqual(rankUnsafeFlag(unsafeFact), 0)
    })

    test('external facts cache their conservative declaration scan', () => {
        let conditionReads = 0
        const declaration: FactDeclaration = {
            ...factDeclaration(),
            get condition() {
                conditionReads++
                if (conditionReads > 1)
                    throw new Error('external declaration was rescanned')
                return '&:hover'
            },
        }
        const fact = classFact('external', [declaration], [], [], false)

        assert.notEqual(rankUnsafeFlag(fact), 0)
        assert.notEqual(rankUnsafeFlag(fact), 0)
        assert.equal(conditionReads, 1)
    })

    test('mergeFacts carries unread custom-property exclusions in CSS order', () => {
        const graph = graphOf([])
        const scope = {
            keyFacts: graph,
            mergeFacts: graph,
            mergeMemo: new MergeFactMemo(graph),
        }
        const custom: Declaration = {
            ...source,
            property: '--tw-font-weight',
            value: 'var(--font-weight-semibold)',
        }
        const font: Declaration = {
            ...source,
            property: 'font-weight',
            value: 'var(--font-weight-semibold)',
        }
        const omitted = mergeFacts(mergeInput([custom, font]), scope)
        assert.deepEqual(omitted.omitted, [
            {
                property: '--tw-font-weight',
                value: 'var(--font-weight-semibold)',
                important: false,
                reason: 'unread-custom-property',
            },
        ])
        assert.equal(omitted.declarations.length, 1)

        const certified: Declaration = {
            ...source,
            property: 'border-style',
            value: 'var(--tw-border-style)',
        }
        const mixed = mergeFacts(
            {
                declarations: [certified, custom, font],
                certifiedDefaults: new Set([certified]),
                kept: [custom, font],
                important: false,
            },
            scope
        )
        assert.deepEqual(
            mixed.omitted.map(({ reason }) => reason),
            ['certified-default', 'unread-custom-property']
        )

        const elementCustom = mergeFacts(mergeInput([custom]), scope)
        assert.deepEqual(elementCustom.omitted, [])
        assert.equal(elementCustom.declarations.length, 1)

        const foreignCustom = mergeFacts(
            mergeInput([{ ...custom, target: '.child', foreign: true }]),
            scope
        )
        assert.deepEqual(foreignCustom.omitted, [
            {
                property: '--tw-font-weight',
                value: 'var(--font-weight-semibold)',
                important: false,
                reason: 'unread-custom-property',
            },
        ])
        assert.deepEqual(foreignCustom.declarations, [])
    })
})
