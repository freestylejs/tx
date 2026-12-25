/**
 * The user-facing types of the forms, checked by TypeScript over the facade sources and declarations generated from
 * the recorded summaries (entry `app` on Tailwind 4.3.3, entry `admin` on 4.0.0): every form accepted, a wrong key,
 * class, variant or key name rejected, the remedy named before `tx prepare`, and compiler ⇔ types agreement on the
 * sample classes (I8 subset): a class types under the key the host's facts give it and under no other.
 */
import { describe, expect, test } from 'vitest'
import { type Edge, recordedKeys, SAMPLE_CLASSES } from './support/fixtures.ts'
import { preparedTypes } from './support/prepared.ts'
import { typeCheck } from './support/type_check.ts'

const FORMS = `import { tx } from '@tailwind-x/core'
import { tx as admin } from '@tailwind-x/core/entries/admin'

export const styles = tx.create({
    card: {
        padding: 'p-4',
        backgroundColor: ['bg-red-500', 'hover:bg-red-600', 'bg-red-500/50', 'bg-[#123456]'],
        width: ['w-1/2', 'w-13', 'w-[3px]'],
        zIndex: '-z-13',
        fontSize: 'text-sm/6',
        margin: ['m-2!', '!m-1', 'md:hover:m-4'],
        utilities: ['group', 'peer/field'],
        $hover: { color: 'text-white', $md: { padding: 'p-[3px]' } },
        $focusVisible: { outlineStyle: 'outline-solid' },
        $atMd: { display: 'grid' },
        $groupHover: { opacity: 'opacity-50' },
    },
})
export const one = tx.style({ display: 'flex', padding: '[padding-top:3px]' })
export const props = tx.props(styles.card, one, false, null, undefined, [one, [styles.card]])
export const name: string = tx.className(styles.card, one)
export const composed = tx.compose(styles.card, one)
export const adminStyle = admin.style({ padding: 'p-4' })
export const nested = tx.style({ $dark: { $hover: { $md: { padding: 'p-2' } } } })

// @ts-expect-error a class of another key
tx.style({ padding: 'bg-red-500' })
// @ts-expect-error a class Tailwind does not have
tx.style({ padding: 'p-nope' })
// @ts-expect-error an unknown variant
tx.style({ $nope: { padding: 'p-4' } })
// @ts-expect-error a key that does not exist
tx.style({ paddding: 'p-4' })
// @ts-expect-error an empty array
tx.style({ padding: [] })
// @ts-expect-error a 4.3.3 class in the 4.0.0 entry
admin.style({ padding: 'pbs-4' })
`

/** One accepted and one rejected write per sample class, from the recorded facts of `edge`. */
function agreement(edge: Edge, api: string): string {
    const keys = recordedKeys(edge)
    const lines: string[] = []
    for (const candidate of SAMPLE_CLASSES) {
        const key = keys[candidate]
        if (key === null || key === undefined || key === 'utilities') continue
        lines.push(
            `${api}.style({ ${JSON.stringify(key)}: ${JSON.stringify(candidate)} })`
        )
        // An arbitrary value is typed by a loose pattern under every functional key; the compiler checks its key.
        if (/[[(]/u.test(candidate)) continue
        const other = key === 'opacity' ? 'zIndex' : 'opacity'
        lines.push(
            '// @ts-expect-error another key',
            `${api}.style({ ${JSON.stringify(other)}: ${JSON.stringify(candidate)} })`
        )
    }
    return lines.join('\n')
}

describe('prepared types', () => {
    const files = preparedTypes()

    test('every form types; each wrong write is an error', () => {
        expect(typeCheck(files, { 'src/forms.ts': FORMS }).diagnostics).toEqual(
            []
        )
    }, 120_000)

    test('compiler ⇔ types: each sample class types under its fact key only, on both edges', () => {
        const cases = {
            'src/agreement.ts': [
                "import { tx } from '@tailwind-x/core'",
                "import { tx as admin } from '@tailwind-x/core/entries/admin'",
                agreement('4.3.3', 'tx'),
                agreement('4.0.0', 'admin'),
                '',
            ].join('\n'),
        }
        expect(cases['src/agreement.ts'].split('\n').length).toBeGreaterThan(80)
        expect(typeCheck(files, cases).diagnostics).toEqual([])
    }, 120_000)
})

describe('before tx prepare', () => {
    test('a style is typed as the marker that names the remedy', () => {
        const { diagnostics } = typeCheck([], {
            'src/unprepared.ts':
                "import { tx } from '@tailwind-x/core'\nexport const s = tx.style({ padding: 'p-4' })\n",
        })
        expect(diagnostics.join('\n')).toContain(
            '__tx_types_missing__run_tx_prepare__'
        )
        expect(diagnostics, `${diagnostics.join('\n')}`).toHaveLength(1)
    }, 120_000)
})
