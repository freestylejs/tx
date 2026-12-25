/** What the oracle makes of a module's source: the same program, with its comparisons and member reads shown. */
import { beforeAll, describe, expect, test } from 'vitest'
import { valuesOf } from '../oracle/asked_words.ts'
import { instrumented } from '../oracle/instrumented.ts'
import { UNDEFINED_WORD as U } from '../oracle/variant_probe.ts'
import { loadParser, type Parse } from '../oracle/words.ts'

let parse: Parse
beforeAll(async () => {
    parse = await loadParser()
})

/** The instrumented source, without the numbers of its sites. */
const shown = (source: string): string =>
    instrumented(source, (text) => parse(text))
        .replaceAll(' globalThis.__oracle.', '$')
        .replaceAll(/\((\d+),\(/gu, '(#,(')

describe('an instrumented module', () => {
    test.each([
        ['a===b', '$compare("===",a,b)'],
        ['a!==b&&(c,d)==e', '$compare("!==",a,b)&&$compare("==",(c,d),e)'],
        ['a==="x"||typeof a!=b', '$compare("===",a,"x")||typeof a!=b'],
        ['a===1||a==null', '$compare("===",a,1)||a==null'],
        ['a in b', '$compare("in",a , b)'],
        ['a[b]', '$object(#,(a))[$key(#,(b))]'],
        ['a[0]', '$object(#,(a))[$key(#,(0))]'],
        ['a.b', 'a.b'],
        ['let {[a]:b}=c', 'let {[$key(#,(a))]:b}=$object(#,(c))'],
        [
            '({[a]:b,[c]:d}=factory())',
            '({[$key(#,(a))]:b,[$key(#,(c))]:d}=$object(#,($object(#,(factory())))))',
        ],
        [
            'const {[a[b]]:c=0}=d[e]',
            'const {[$key(#,($object(#,(a))[$key(#,(b))]))]:c=0}=$object(#,($object(#,(d))[$key(#,(e))]))',
        ],
        ['let {a:b}=c', 'let {a:b}=c'],
        ['(a,b)[(c,d)]=1', '($object(#,(a,b)))[($key(#,(c,d)))]=1'],
        ['a[b[c]]', '$object(#,(a))[$key(#,($object(#,(b))[$key(#,(c))]))]'],
        ['a[b][c]', '$object(#,($object(#,(a))[$key(#,(b))]))[$key(#,(c))]'],
        [
            'a[b]===c[d]',
            '$compare("===",$object(#,(a))[$key(#,(b))],$object(#,(c))[$key(#,(d))])',
        ],
        ['a?.[b](c)', '$object(#,(a))?.[$key(#,(b))](c)'],
        ['a?.b[c].d', '$object(#,(a?.b))?.[$key(#,(c))].d'],
        ['(a?.b)[c]', '($object(#,(a?.b)))[$key(#,(c))]'],
        ['new a[b](c[d])', 'new a[b]($object(#,(c))[$key(#,(d))])'],
        ['new a[b].c[d]', 'new a[b].c[d]'],
        [
            'switch(a){case"x":case b:case c===d:default:}',
            'switch($switched(#,(a))){case$matched(#,("x")):case $matched(#,(b)):case $matched(#,($compare("===",c,d))):default:}',
        ],
        [
            'switch(a){case 1:}',
            'switch($switched(#,(a))){case $matched(#,(1)):}',
        ],
        ['switch(a){case true:}', 'switch(a){case true:}'],
    ])('%s', (source, expected) => {
        expect(shown(source)).toBe(expected)
        parse(instrumented(source, (text) => parse(text)))
    })

    test('does not call a member of a base class the object of', () => {
        expect(shown('class A extends B{c(d){return super[d]}}')).toBe(
            'class A extends B{c(d){return super[d]}}'
        )
    })
})

describe('the value a text was looked up for', () => {
    test.each([
        [U, U, 'glass-smoked', ['glass-smoked']],
        [U, `--filter-${U}`, '--filter-glass', ['glass']],
        [U, `--filter-${U}`, '--color-red', []],
        [U, `preset.${U}!`, 'preset.glass!', ['glass']],
        [U, `${U}/${U}`, 'silver-haze/silver-haze', ['silver-haze']],
        [U, `pre-${U}/${U}-${U}!`, 'pre-a-b/a-b-a-b!', ['a-b']],
        [U, `${U}${U}`, 'abab', ['ab']],
        [U, `${U}/${U}`, 'ab/ac', []],
        [U, `${U}/${U}`, 'ab/abc', []],
        [U, `${U}/${U}`, '/', []],
        [U, `${U}/${U}`, 'ab-ab', []],
        [`${U}%`, `${U}/${U}`, 'half/half', ['half%']],
        [U, `--filter-${U}`, '--filter-', []],
        [`${U}.${U}`, `--x-${U}_${U}`, '--x-optics-1_5', ['optics-1.5']],
        [`${U}.${U}`, `${U}_${U}`, 'a_b_c', ['a.b.c', 'a.b_c', 'a_b.c']],
        [`${U}.${U}`, `${U}${U}`, 'ab', ['a.b']],
        [`${U}.${U}`, U, 'ab', []],
        [`${U}%`, U, 'half', ['half%']],
        [`${U}%`, `--x-${U}%`, '--x-half%', ['half%']],
        [`${U}%`, `--x-${U}%`, '--x-half', []],
    ])('asked %s, shown %s, among %s', (question, spelled, text, values) => {
        expect([...new Set(valuesOf(question, spelled, text))]).toEqual(values)
    })
})
