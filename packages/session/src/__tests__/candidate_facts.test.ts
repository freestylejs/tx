import { type FactAnswer, ResidualCodec } from '@tailwind-x/model'
import {
    CLASS_IMPORTANT,
    CLASS_NARROWER,
    CLASS_UNCERTIFIED,
} from '@tailwind-x/model'
import { expect, test } from 'vitest'
import { factsOf } from '../queries/candidate_query.ts'

const ANSWER = {
    ok: true,
    unlisted: false,
    used: {
        candidate: 'hover:placeholder-red-500!',
        base: 'placeholder-red-500',
        variants: ['hover'],
        important: true,
        flags: CLASS_NARROWER,
        variantTarget: null,
        fact: {
            candidate: 'placeholder-red-500',
            key: { kind: 'key', key: 'color' },
            important: false,
            target: '&::placeholder',
            cells: [{ target: '&::placeholder', cells: ['color'] }],
            properties: ['color'],
            declarations: [],
            omitted: [],
            variables: [],
        },
    },
} satisfies FactAnswer

test('candidate facts share the residual codec for variant targets and class flags', () => {
    const codec = new ResidualCodec(
        new Map([['&::placeholder', 'placeholder']])
    )
    const result = factsOf(ANSWER, codec)
    expect(result).toEqual({
        candidate: ANSWER.used.candidate,
        key: 'color',
        cells: ['["hover","placeholder"]\u001fcolor'],
        flags: CLASS_NARROWER | CLASS_IMPORTANT,
    })
    expect(Object.isFrozen(result)).toBe(true)
    expect(Object.isFrozen(result?.cells)).toBe(true)
    expect(
        factsOf({ ...ANSWER, used: { ...ANSWER.used, important: null } }, codec)
            ?.flags
    ).toBe(CLASS_NARROWER | CLASS_UNCERTIFIED)
    expect(
        factsOf(
            {
                ok: false,
                reason: 'not emitted',
                unavailable: true,
                nearest: [],
            },
            codec
        )
    ).toBeNull()
    expect(factsOf(undefined, codec)).toBeNull()
})
