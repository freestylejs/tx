/**
 * The `@tailwind-x/core` subpaths public-api §2 lists are the package's export map: a subpath added to or removed from
 * `package.json` without the reference, or the reverse, fails here.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const REFERENCE = path.join(here, '../../../../docs/reference/public-api.md')
const MANIFEST = path.join(here, '../../package.json')

test('public-api §2 lists exactly the export map', () => {
    const text = readFileSync(REFERENCE, 'utf8')
    const block =
        /<!-- tailwind-x-package-subpaths:start -->([\s\S]*?)<!-- tailwind-x-package-subpaths:end -->/u.exec(
            text
        )
    assert.ok(block, 'the subpath markers are in public-api.md')
    const documented = [...block[1]!.matchAll(/^- `([^`]+)`$/gmu)]
        .map((match) => match[1]!)
        .sort()
    const exported = Object.keys(
        (JSON.parse(readFileSync(MANIFEST, 'utf8')) as { exports: object })
            .exports
    )
        .filter((subpath) => subpath !== './package.json')
        .sort()
    assert.deepEqual(documented, exported)
})
