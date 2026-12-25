/**
 * `docs/reference/cli.md` is the rendered `tx` program: every command, argument and option as the program's own
 * help prints it. `pnpm docs:cli` (`TX_UPDATE_DOCS=1`) rewrites the page.
 */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'vitest'
import { DEFAULT_COMMANDS } from '../program.ts'
import { renderCliReference } from '../reference/cli_reference.ts'

const REFERENCE = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../docs/reference/cli.md'
)

describe('the CLI reference', () => {
    test('the page is the rendered program', async () => {
        const rendered = await renderCliReference()
        if (process.env.TX_UPDATE_DOCS === '1')
            writeFileSync(REFERENCE, rendered)
        assert.equal(readFileSync(REFERENCE, 'utf8'), rendered)
    })

    test('every command the program registers has its section', async () => {
        const rendered = await renderCliReference()
        const sections = [...rendered.matchAll(/^## `tx (\S+)`$/gmu)].map(
            (match) => match[1]
        )
        assert.equal(sections.length, DEFAULT_COMMANDS.length)
        for (const name of ['build', 'check', 'package', 'prepare', 'version'])
            assert.ok(sections.includes(name), name)
        // `tx package` writes the targets the config names: no target flags.
        assert.doesNotMatch(rendered, /--target|--out-dir/u)
        assert.match(rendered, /package again on every change, until Ctrl-C/u)
    })
})
