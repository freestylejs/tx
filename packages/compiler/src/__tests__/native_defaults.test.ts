import assert from 'node:assert/strict'
import { test } from 'vitest'
import { SURFACE } from './support/program.ts'
import { compileSources } from './support/sources.ts'

const SOURCE = `import { tx } from '@tailwind-x/core'
const tokens = tx.defineTokens({ color: { fixedRed: tx.token() } })
export const theme = tx.createTheme(tokens, t => ({ color: { fixedRed: t.native.color('red-500') } }))
`

test('an absent transitive dependency or a cycle fails closed at the native name', () => {
    for (const values of [
        { '--color-red-500': 'var(--missing)' },
        { '--color-red-500': 'var(--color-red-500)' },
        {
            '--color-red-500': 'var(--color-red-600)',
            '--color-red-600': 'var(--color-red-500)',
        },
        { '--color-red-500': 'var(\\2d-unknown)' },
    ]) {
        const surface = { ...SURFACE, defaultValues: values }
        const result = compileSources({ 'main.ts': SOURCE }, {}, { surface })
        assert.deepEqual(result.allCodes, ['TX1266'])
        const diagnostic = result.themeDiagnostics[0]
        assert.equal(diagnostic?.location?.file, 'main.ts')
        assert.equal(diagnostic?.location?.line, 3)
        assert.match(diagnostic?.message ?? '', /certif/u)
    }
})
