/**
 * `@tailwind-x/core/diagnostics.schema.json` (public-api §2, §11.2), the schema of the JSON reports: it ships at the
 * package root and resolves by that name.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { expect, test } from 'vitest'

test('diagnostics.schema.json ships at the package root and resolves by its public name', () => {
    const root = path.join(import.meta.dirname, '../..')
    const manifest = JSON.parse(
        readFileSync(path.join(root, 'package.json'), 'utf8')
    ) as { files: string[] }
    expect(manifest.files).toContain('diagnostics.schema.json')
    // The package's own name resolves through its `exports`, as an installed copy's does.
    const file = createRequire(import.meta.url).resolve(
        '@tailwind-x/core/diagnostics.schema.json'
    )
    expect(file).toBe(path.join(root, 'diagnostics.schema.json'))
    const schema = JSON.parse(readFileSync(file, 'utf8'))
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')
    expect(schema.properties.format).toEqual({ const: 1 })
})
