/**
 * The TUI is loaded only when it draws: `tx` run as a process whose stdout is a pipe, with the format resolved
 * to `pretty`, imports none of Ink, React or clack, nor the TUI's drawing module, for a reported command (`check`)
 * and for `tx init`. A resolve hook records every module the process loads; the control run shows the hook sees Ink
 * and React when the drawing module is imported.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'

const PACKAGES = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../..'
)
const BIN = path.join(PACKAGES, 'core/src/bin.ts')
const DRAWING = path.join(PACKAGES, 'cli/src/report/tui/ink_frame.ts')

const HOOK = `import { appendFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
registerHooks({
    resolve(specifier, context, next) {
        const resolved = next(specifier, context)
        appendFileSync(process.env.TX_TRACE_FILE, resolved.url + '\\n')
        return resolved
    },
})
`

/** The modules a `node` run loaded, as file URLs, with its exit code and output. */
function traced(args: readonly string[], cwd: string) {
    const directory = tempProject({ 'hook.mjs': HOOK })
    const trace = path.join(directory, 'trace.txt')
    fs.writeFileSync(trace, '')
    const run = spawnSync(
        process.execPath,
        [
            '--conditions=@tailwind-x/source',
            '--import',
            pathToFileURL(path.join(directory, 'hook.mjs')).href,
            ...args,
        ],
        {
            cwd,
            encoding: 'utf8',
            env: { ...process.env, TX_TRACE_FILE: trace, TX_FORMAT: 'pretty' },
            timeout: 120_000,
        }
    )
    return {
        status: run.status,
        output: `${run.stdout}${run.stderr}`,
        modules: fs.readFileSync(trace, 'utf8').split('\n').filter(Boolean),
    }
}

const TUI_MODULE =
    /\/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?(?:ink|react|react-reconciler|@clack\/prompts|@clack\/core)\/|\/report\/tui\/ink_frame\.ts$/u

const tuiModules = (modules: readonly string[]) =>
    modules.filter((url) => TUI_MODULE.test(url))

describe('the TUI loads only when it draws', { timeout: 180_000 }, () => {
    test('tx check off a terminal with TX_FORMAT=pretty loads no TUI module', () => {
        const run = traced([BIN, 'check'], tempProject({}))
        assert.equal(run.status, 1, run.output)
        assert.match(run.output, /TX0001/u)
        assert.ok(
            run.modules.some((url) =>
                url.endsWith('/cli/src/report/reporter.ts')
            ),
            'the trace covers the CLI'
        )
        assert.deepEqual(tuiModules(run.modules), [])
    })

    test('tx init off a terminal with TX_FORMAT=pretty asks nothing and loads no TUI module', () => {
        const root = tempProject({})
        const run = traced([BIN, 'init'], root)
        assert.equal(run.status, 0, run.output)
        assert.match(run.output, /^initialized TX project at /mu)
        assert.ok(fs.existsSync(path.join(root, 'tx.config.ts')))
        assert.deepEqual(tuiModules(run.modules), [])
    })

    test('control: importing the drawing module loads Ink and React, and the hook sees them', () => {
        const run = traced(
            [
                '--input-type=module',
                '-e',
                `await import(${JSON.stringify(pathToFileURL(DRAWING).href)})`,
            ],
            PACKAGES
        )
        assert.equal(run.status, 0, run.output)
        const loaded = tuiModules(run.modules)
        assert.ok(
            loaded.some((url) => /\/ink\//u.test(url)),
            loaded.join('\n')
        )
        assert.ok(
            loaded.some((url) => /\/react\//u.test(url)),
            loaded.join('\n')
        )
    })
})
