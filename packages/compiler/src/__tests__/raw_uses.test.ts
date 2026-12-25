/**
 * Raw class consumers (styling guide "Passing styles around"; TX1502, TX1504): a style reaching class text is TX1502
 * at the place the frontend reports, whether it is local, imported, or passed through a helper; a whole `tx.create()`
 * result is TX1504; the supported outputs and runtime values are nothing. Real sources through the frontend, then the
 * compiler.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { compileSources } from './support/sources.ts'

const FACTS = {
    flex: { key: 'display', cells: ['display'] },
    'text-black': { key: 'color', cells: ['color'] },
    'text-white': { key: 'color', cells: ['color'] },
} as const

const STYLES = `import { tx } from '@tailwind-x/core'
export const s = tx.create({ base: { display: 'flex' }, active: { color: 'text-black' } })
export const one = tx.style({ color: 'text-white' })
`

/** `code line:column message` of each diagnostic of `app.tsx`. */
function reported(app: string): string[] {
    const { program } = compileSources(
        { 'styles.ts': STYLES, 'app.tsx': app },
        FACTS
    )
    return program.diagnostics.map(
        (diagnostic) =>
            `${diagnostic.code} ${diagnostic.location?.line}:${diagnostic.location?.column} ${diagnostic.message}`
    )
}

describe('TX1502: a style reaches a raw class consumer', () => {
    test('a local style', () => {
        assert.deepEqual(
            reported(
                `import { tx } from '@tailwind-x/core'\nconst local = tx.style({ display: 'flex' })\nexport const A = () => <div className={local} />\n`
            ),
            [
                'TX1502 3:40 Style tx.style() reaches raw class consumer className: a style is not a class string',
            ]
        )
    })

    test('an imported member and an imported tx.style', () => {
        assert.deepEqual(
            reported(
                `import { s, one } from './styles.ts'\ndeclare const clsx: any\nexport const c = clsx(s.active, one)\n`
            ),
            [
                'TX1502 3:23 Style "active" of tx.create() reaches raw class consumer clsx(): a style is not a class string',
                'TX1502 3:33 Style tx.style() reaches raw class consumer clsx(): a style is not a class string',
            ]
        )
    })

    test('an alias through a helper, and a parameter sink at its call site', () => {
        assert.deepEqual(
            reported(
                `import { s } from './styles.ts'\nconst pick = (on: boolean) => { const st = on ? s.active : s.base; return st }\nfunction raw(x: any) { return <i className={x} /> }\nexport const A = ({ on }: any) => <div className={pick(on)}>{raw(s.base)}</div>\n`
            ),
            [
                'TX1502 4:51 Style "active" of tx.create() reaches raw class consumer className: a style is not a class string',
                'TX1502 4:62 Style "base" of tx.create() reaches raw class consumer raw() → className: a style is not a class string',
            ]
        )
    })
})

describe('TX1504: a whole tx.create() result', () => {
    test('a sheet in a raw consumer is a container, not a style', () => {
        const [line] = reported(
            `import { s } from './styles.ts'\nexport const A = () => <div className={s} />\n`
        )
        assert.equal(
            line,
            'TX1504 2:40 A whole tx.create() result reaches raw class consumer className: it is a container of styles, not a style'
        )
    })
})

describe('the supported forms say nothing', () => {
    test('tx.className, tx.props, a runtime value, a string', () => {
        assert.deepEqual(
            reported(
                `import { tx } from '@tailwind-x/core'\nimport { s } from './styles.ts'\nimport { other } from 'elsewhere'\nconst pick = (on: boolean) => (on ? s.active : s.base)\nexport const A = ({ on }: any) => <div className={tx.className(pick(on))} {...tx.props(pick(on))}><i className={other} /><b className={'p-1'} /></div>\n`
            ),
            []
        )
    })
})
