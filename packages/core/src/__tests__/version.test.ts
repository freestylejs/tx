import { readFileSync } from 'node:fs'
import path from 'node:path'
import { TX_VERSION } from '../version.ts'
import { expect, test } from 'vitest'

test('TX_VERSION is the package version', () => {
    const manifest = JSON.parse(
        readFileSync(
            path.join(import.meta.dirname, '../../package.json'),
            'utf8'
        )
    ) as { version: string }
    expect(TX_VERSION).toBe(manifest.version)
})
