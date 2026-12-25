/**
 * `tx inspect`, `tx inspect-token` and `tx inspect-theme` through the real session on both Tailwind edges (live tier):
 * a style's rows by id, a token, a Theme Family in a mode; an unknown style is TX0001 with the nearest
 * id, an unknown token or family TX1259, a bad mode TX1261, all exit 1. Inspecting writes nothing: the project tree
 * and the store are byte-identical before and after. `tx inspect <file>.txm` prints a linked index validated; a
 * tampered one is TX1601.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PackageFiles } from '@tailwind-x/model'
import { Session } from '@tailwind-x/session'
import { type Edge, edgeProject, tempProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { CliProgram } from '../program.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const FILES = {
    'tx.config.ts': `export default { entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } } }\n`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/tokens.ts': `import { tx } from '@tailwind-x/core'

export const tokens = tx.defineTokens({
    color: { surface: tx.token(), ink: tx.token() },
})
`,
    'src/theme.ts': `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

export const appTheme = tx.createTheme(tokens, {
    color: { surface: ['#ffffff', '#0b0b0b'], ink: '#123456' },
})
`,
    'src/button.ts': `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.js'

const styles = tx.create({
    root: { padding: 'p-4', backgroundColor: tokens.color.surface, color: 'hover:text-red-500' },
})
export const button = tx.className(styles.root)
`,
}

async function tx(args: readonly string[], cwd: string) {
    const out: string[] = []
    const err: string[] = []
    const code = await new CliProgram({
        version: '0.0.0',
        io: {
            stdout: (text) => out.push(text),
            stderr: (text) => err.push(text),
        },
        cwd,
        env: {},
        isTTY: false,
        startSession: (options) => Session.start(options),
    }).run(args)
    return { code, out: out.join(''), err: err.join('') }
}

/** A digest of every file under `dir` (path and bytes); `node_modules` left out except the store. */
function treeDigest(dir: string): string {
    const hash = createHash('sha256')
    const walk = (at: string) => {
        for (const entry of fs
            .readdirSync(at, { withFileTypes: true })
            .sort((a, b) => (a.name < b.name ? -1 : 1))) {
            const full = path.join(at, entry.name)
            const rel = path.relative(dir, full).split(path.sep).join('/')
            const store = 'node_modules/.cache/tailwind-x'
            if (
                entry.isDirectory() &&
                rel.startsWith('node_modules') &&
                !store.startsWith(rel) &&
                !rel.startsWith(store)
            )
                continue
            if (entry.isDirectory()) walk(full)
            else if (entry.isFile())
                hash.update(rel).update('\0').update(fs.readFileSync(full))
        }
    }
    walk(dir)
    return hash.digest('hex')
}

for (const edge of EDGES)
    describe(`tx inspect on Tailwind ${edge}`, { timeout: 240_000 }, () => {
        test('a style, a token and a theme by name; unknown names and modes fail with exit 1; nothing written', async () => {
            const root = edgeProject(edge, FILES)
            const built = await tx(['build', '--format', 'line'], root)
            assert.equal(built.code, 0, built.out + built.err)
            const before = treeDigest(root)

            const style = await tx(
                [
                    'inspect',
                    'project:src/button.ts#styles.root',
                    '--format',
                    'line',
                ],
                root
            )
            assert.equal(style.code, 0, style.out + style.err)
            assert.equal(
                style.out,
                [
                    'project:src/button.ts#styles.root in app',
                    '  src/button.ts:4:16: classes p-4 bg-surface hover:text-red-500',
                    '  writes:',
                    '  src/button.ts:5:13: padding p-4 (replace)',
                    '  src/button.ts:5:29: backgroundColor bg-surface (replace)',
                    '  src/button.ts:5:68: color hover:text-red-500 (replace)',
                    '',
                ].join('\n')
            )
            const json = await tx(
                [
                    'inspect',
                    'project:src/button.ts#styles.root',
                    '--format',
                    'json',
                ],
                root
            )
            const document = JSON.parse(json.out) as {
                command: string
                style: { entry: string; rows: { candidate: string }[] }
            }
            assert.equal(document.command, 'inspect')
            assert.deepEqual(
                document.style.rows.map((row) => row.candidate),
                ['p-4', 'bg-surface', 'hover:text-red-500']
            )

            const unknown = await tx(
                [
                    'inspect',
                    'project:src/button.ts#styles.rot',
                    '--format',
                    'line',
                ],
                root
            )
            assert.equal(unknown.code, 1)
            assert.match(
                unknown.out,
                /error TX0001: unknown style project:src\/button\.ts#styles\.rot\n.*fix TX0001: Did you mean project:src\/button\.ts#styles\.root\?\n/u
            )

            const token = await tx(
                ['inspect-token', 'color.surface', '--format', 'line'],
                root
            )
            assert.equal(token.code, 0, token.out)
            assert.equal(
                token.out,
                'color.surface in app: var(--color-surface) (contract src/tokens.ts#tokens, runtime)\n  appTheme: light #ffffff, dark #0b0b0b\n'
            )
            const misspelt = await tx(
                ['inspect-token', 'color.surfce', '--format', 'line'],
                root
            )
            assert.equal(misspelt.code, 1)
            assert.match(
                misspelt.out,
                /error TX1259: token color\.surfce is not in entry app\n.*Did you mean color\.surface\?/u
            )

            const dark = await tx(
                [
                    'inspect-theme',
                    'appTheme',
                    '--mode',
                    'dark',
                    '--format',
                    'line',
                ],
                root
            )
            assert.equal(dark.code, 0, dark.out)
            assert.match(
                dark.out,
                /^appTheme in app: dark \(id .*, root, default /u
            )
            assert.match(
                dark.out,
                /\n {2}color\.ink: #123456\n {2}color\.surface: #0b0b0b\n$/u
            )
            const system = await tx(
                [
                    'inspect-theme',
                    'appTheme',
                    '--entry',
                    'app',
                    '--format',
                    'line',
                ],
                root
            )
            assert.equal(system.code, 0, system.out)
            assert.match(
                system.out,
                /: system \(.*\n {2}system: light baseline/u
            )
            const mode = await tx(
                [
                    'inspect-theme',
                    'appTheme',
                    '--mode',
                    'dim',
                    '--format',
                    'line',
                ],
                root
            )
            assert.equal(mode.code, 1)
            assert.match(mode.out, /error TX1261: /u)
            const family = await tx(
                ['inspect-theme', 'appThem', '--format', 'json'],
                root
            )
            assert.equal(family.code, 1)
            assert.deepEqual(
                (
                    JSON.parse(family.out) as {
                        diagnostics: { code: string }[]
                    }
                ).diagnostics.map((item) => item.code),
                ['TX1259']
            )

            assert.equal(treeDigest(root), before)
        })
    })

describe('tx inspect <file>.txm', () => {
    const DIGEST = `sha256:${'0'.repeat(64)}`

    function index(version = '1.2.3') {
        const body = {
            format: 1,
            txAbi: 1,
            package: '@acme/ui',
            version,
            producerEntryKind: 'logical',
            modules: {
                'src/button.ts': {
                    file: 'app.modules/button.txm',
                    digest: DIGEST,
                    dependencies: [],
                    sidecars: ['metadata'],
                },
            },
            sidecars: {
                metadata: {
                    kind: 'metadata',
                    file: 'app.sidecars/metadata.txm',
                    digest: DIGEST,
                },
            },
            exports: { button: { modules: ['src/button.ts'], imports: {} } },
            imports: {},
        }
        return { ...body, manifestDigest: PackageFiles.digest(body) }
    }

    test('prints a linked index validated; a tampered one is TX1601, exit 1', async () => {
        const root = tempProject({
            'dist/tx/app.txm': PackageFiles.text(index()),
            'bad/app.txm': PackageFiles.text({ ...index(), version: '1.2.4' }),
        })
        const shown = await tx(
            ['inspect', 'dist/tx/app.txm', '--format', 'line'],
            root
        )
        assert.equal(shown.code, 0, shown.out + shown.err)
        assert.match(
            shown.out,
            /^dist\/tx\/app\.txm: @acme\/ui@1\.2\.3 \(format 1, txAbi 1\)\n {2}manifest sha256:[0-9a-f]{64}, unsigned\n {2}module src\/button\.ts -> app\.modules\/button\.txm sha256:0{64}\n {2}export button: src\/button\.ts\n {2}sidecar metadata -> app\.sidecars\/metadata\.txm sha256:0{64}\n$/u
        )
        const json = await tx(
            ['inspect', 'dist/tx/app.txm', '--format', 'json'],
            root
        )
        assert.deepEqual(
            (JSON.parse(json.out) as { index: unknown }).index,
            index()
        )
        const tampered = await tx(
            ['inspect', 'bad/app.txm', '--format', 'line'],
            root
        )
        assert.equal(tampered.code, 1)
        assert.match(tampered.out, /^bad\/app\.txm: error TX1601: /u)
        const missing = await tx(
            ['inspect', 'none.txm', '--format', 'line'],
            root
        )
        assert.equal(missing.code, 1)
        assert.match(
            missing.out,
            /^none\.txm:1:1: error TX0001: cannot read none\.txm: ENOENT/u
        )
    })
})
