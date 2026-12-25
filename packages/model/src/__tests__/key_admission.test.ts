/**
 * Admission (keys-and-merging §6): a key allows its own property's longhands (a direction group: every directional
 * property's); a class is admitted when it styles the element, every CSS-property cell is allowed, and every helper
 * variable it writes is read only by allowed properties.
 */
import assert from 'node:assert/strict'
import {
    admissionSignature,
    AdmissionSignatures,
    AdmissionCells,
    KeyAdmission,
    keyLonghands,
    LevelOneKnowledge,
} from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { CORE, cls, state } from './support/evidence.ts'

const knowledge = new LevelOneKnowledge(
    state([
        ...CORE,
        cls('reset-control', [['all', 'unset']]),
        cls('legacy-before', [['color', 'red', ['&:before']]]),
        cls('px-4', [['padding-inline', 'calc(var(--spacing) * 4)']]),
        cls('py-4', [['padding-block', 'calc(var(--spacing) * 4)']]),
        cls('ps-4', [['padding-inline-start', 'calc(var(--spacing) * 4)']]),
        cls('linked-inline', [
            ['--card-inline', '2rem'],
            ['inline-size', 'var(--card-inline)'],
        ]),
        cls('linked-font', [
            ['--card-font', 'small-caps'],
            ['font-variant', 'var(--card-font)'],
        ]),
    ])
)
const refusal = (keys: readonly string[], candidate: string) => {
    const fact = knowledge.fact(candidate)
    assert.ok(fact, candidate)
    return new KeyAdmission(keys).refusal(fact)
}

describe('KeyAdmission', () => {
    test('interned signatures and cell coverage project the same relation as refusal', () => {
        const pool = new AdmissionSignatures()
        const admission = new AdmissionCells()
        const policies = [
            ['all'],
            ['width'],
            ['width', 'height'],
            ['paddingInline'],
            ['padding'],
            ['fontSize'],
            ['fontSize', 'lineHeight'],
            ['boxShadow'],
            ['color'],
            ['overflow', 'textOverflow', 'whiteSpace'],
            ['margin'],
        ]
        for (const candidate of knowledge.candidates) {
            const fact = knowledge.fact(candidate)
            if (!fact) continue
            const signature = admissionSignature(fact)
            const index = pool.intern(signature)
            assert.equal(pool.intern(admissionSignature(fact)), index)
            const requirement = admission.required(signature)
            for (const keys of policies) {
                const covered = new Set(
                    keys.flatMap((key) => admission.coverage(key))
                )
                assert.equal(
                    requirement !== null &&
                        requirement.every((cell) => covered.has(cell)),
                    new KeyAdmission(keys).refusal(fact) === null,
                    `${candidate}: ${keys.join(', ')}`
                )
            }
        }
        assert.ok(pool.entries.length < knowledge.candidates.length)
    })

    test('equal admission shapes share an index in first-use order', () => {
        const width = knowledge.fact('w-8')
        const size = knowledge.fact('size-4')
        const linked = knowledge.fact('linked-inline')
        assert.ok(width && size && linked)
        const pool = new AdmissionSignatures()
        const widthCopy = {
            ...width,
            candidate: 'another-width',
            declarations: width.declarations.map((entry) => ({
                ...entry,
                value: '19px',
            })),
            cells: width.cells.map((entry) => ({
                ...entry,
                cells: [...entry.cells],
            })),
        }
        assert.equal(pool.internFact(width), 0)
        assert.equal(pool.internFact(size), 1)
        assert.equal(pool.internFact(widthCopy), 0)
        assert.equal(pool.intern(admissionSignature(linked)), 2)
        assert.equal(pool.internFact(linked), 2)
        assert.equal(pool.intern({ ...admissionSignature(width) }), 0)
        assert.deepEqual(pool.entries, [
            admissionSignature(width),
            admissionSignature(size),
            admissionSignature(linked),
        ])
        const separate = new AdmissionSignatures()
        assert.equal(separate.internFact(size), 0)
        assert.equal(separate.internFact(width), 1)
    })

    test('fact shapes preserve the complete ordered admission relation', () => {
        const pool = new AdmissionSignatures()
        const reference = new AdmissionSignatures()
        for (const candidate of knowledge.candidates) {
            const fact = knowledge.fact(candidate)
            if (!fact) continue
            const expected = reference.intern(admissionSignature(fact))
            assert.equal(pool.internFact(fact), expected, candidate)
        }
        assert.deepEqual(pool.entries, reference.entries)
    })

    test('equal atomic mode requirements reuse one canonical cell set within an owner', () => {
        const admission = new AdmissionCells()
        const fact = knowledge.fact('w-8')
        assert.ok(fact)
        const signature = admissionSignature(fact)
        const cells = admission.required(signature)
        assert.ok(cells)
        assert.equal(
            cells,
            admission.required({
                target: signature.target,
                writes: signature.writes,
                readers: signature.readers,
            })
        )
        assert.equal(cells, admission.coverage('width'))
        assert.equal(admission.coverage('width'), admission.coverage('width'))
        assert.ok(Object.isFrozen(cells))
        const independent = new AdmissionCells()
        assert.deepEqual(independent.coverage('width'), cells)
        assert.notEqual(independent.coverage('width'), cells)
    })

    test('independent cell owners do not share project-derived requirements', () => {
        const signature = {
            target: '',
            writes: [['auditPhysicalProperty', [['auditPhysicalProperty', 1]]]],
            readers: [],
        } satisfies ReturnType<typeof admissionSignature>
        const first = new AdmissionCells()
        const second = new AdmissionCells()
        const left = first.required(signature)
        const right = second.required(signature)
        assert.deepEqual(left, ['auditPhysicalProperty@0'])
        assert.deepEqual(right, left)
        assert.notEqual(left, right)
        assert.equal(first.required({ ...signature }), left)
        assert.equal(second.required({ ...signature }), right)
    })

    test('all admission uses the same reset footprint and excludes bidi properties', () => {
        assert.equal(refusal(['all'], 'reset-control'), null)
        assert.equal(refusal(['all'], 'p-4'), null)
        assert.equal(refusal(['padding'], 'reset-control')?.code, 'TX1301')
        const reset = new KeyAdmission(['all'])
        assert.ok(!reset.allows('direction'))
        assert.ok(!reset.allows('unicodeBidi'))
        assert.equal(refusal(['color'], 'legacy-before')?.code, 'TX1302')
    })

    test('linked physical footprints are admitted by the same keys as direct writes', () => {
        assert.equal(refusal(['inlineSize'], 'linked-inline'), null)
        assert.equal(refusal(['width', 'height'], 'linked-inline'), null)
        assert.equal(refusal(['width'], 'linked-inline')?.code, 'TX1301')
        assert.equal(refusal(['font'], 'linked-font'), null)
        assert.equal(
            refusal(['fontVariantCaps'], 'linked-font')?.code,
            'TX1301'
        )
    })
    test('a direction group allows every directional longhand, in every writing mode', () => {
        const padding = keyLonghands('padding')
        for (const longhand of [
            'paddingTop',
            'paddingRight',
            'paddingBottom',
            'paddingLeft',
        ])
            assert.ok(padding.has(longhand), longhand)
        assert.ok(new KeyAdmission(['padding']).allows('paddingInlineStart'))
        assert.ok(!new KeyAdmission(['padding']).allows('marginTop'))
    })

    test('width admits w-8 and refuses size-4, which also sets height; width and height admit it', () => {
        assert.equal(refusal(['width'], 'w-8'), null)
        assert.deepEqual(refusal(['width'], 'size-4'), {
            code: 'TX1301',
            property: 'height',
            key: 'height',
        })
        assert.equal(refusal(['width', 'height'], 'size-4'), null)
    })

    test('one directional property allows its longhands only in the writing modes it covers them (tx.member)', () => {
        assert.equal(refusal(['paddingInline'], 'px-4'), null)
        assert.equal(refusal(['paddingInline'], 'ps-4'), null)
        // p-4 sets padding-top, which padding-inline covers only in a vertical mode.
        assert.deepEqual(refusal(['paddingInline'], 'p-4'), {
            code: 'TX1301',
            property: 'paddingBottom',
            key: 'padding',
        })
        assert.equal(refusal(['paddingBlock'], 'px-4')?.code, 'TX1301')
        assert.equal(refusal(['paddingBlock'], 'py-4'), null)
        assert.ok(
            new KeyAdmission(['paddingInline']).allows('paddingInlineEnd')
        )
        assert.ok(!new KeyAdmission(['paddingInline']).allows('paddingLeft'))
    })

    test('padding admits pt-2; alignItems alone refuses place-items-center', () => {
        assert.equal(refusal(['padding'], 'pt-2'), null)
        assert.equal(refusal(['padding'], 'p-4'), null)
        assert.equal(
            refusal(['alignItems'], 'place-items-center')?.code,
            'TX1301'
        )
    })

    test('fontSize admits text-sm (its line-height is a certified default, §3.4); leading-7 needs lineHeight', () => {
        assert.equal(refusal(['fontSize'], 'text-sm'), null)
        assert.deepEqual(refusal(['fontSize'], 'leading-7'), {
            code: 'TX1301',
            property: 'lineHeight',
            key: 'lineHeight',
        })
        assert.equal(refusal(['lineHeight'], 'leading-7'), null)
    })

    test('boxShadow admits shadow-sm, ring-1 and ring-black: their helper variables are read by box-shadow', () => {
        for (const candidate of ['shadow-sm', 'ring-1', 'ring-black'])
            assert.equal(refusal(['boxShadow'], candidate), null, candidate)
        assert.equal(refusal(['color'], 'ring-black')?.code, 'TX1301')
    })

    test('another element is TX1302; a marker or a utilities class is TX1304', () => {
        assert.equal(refusal(['margin'], 'space-x-4')?.code, 'TX1302')
        assert.equal(refusal(['color'], 'placeholder-gray-400')?.code, 'TX1302')
        assert.deepEqual(refusal(['display'], 'group'), { code: 'TX1304' })
    })

    test('overflow alone refuses truncate, which also sets text-overflow and white-space', () => {
        assert.equal(refusal(['overflow'], 'truncate')?.code, 'TX1301')
        assert.equal(
            refusal(['overflow', 'textOverflow', 'whiteSpace'], 'truncate'),
            null
        )
    })
})
