/**
 * Live tier: `tx package` with its real targets over the real session on both Tailwind edges. Precompiled: the marked foundation, additive module CSS, JavaScript with no `@tailwind-x/core` import and no runtime
 * import in a static module, `tx-build.json`, TX1906, TX1908, and TX1601 for authored CSS reading a TX token variable. Linked: the index and its digest, signing and its
 * refusals. Both: one run writes both targets from one revision in one output transaction, each linked index replaced
 * after every other file; a library packaged from two absolute roots gives identical bytes (I11).
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { OutputTransaction, Session } from '@tailwind-x/session'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { PackageCommand } from '../commands/package.ts'
import { LinkedPackageTarget } from '../package/linked_target.ts'
import { PrecompiledTarget } from '../package/precompiled/precompiled_target.ts'
import { CliProgram, DEFAULT_COMMANDS } from '../program.ts'
import { configuredPackage } from './support/package_config.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

const LIBRARY = {
    'tx.config.ts': `export default {
    entries: {
        app: {
            css: './src/styles.css',
            include: ['./src/**/*.{ts,tsx}'],
            output: './dist/app.css',
            cssCandidates: ['underline'],
        },
    },
}
`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/button.tsx': `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { padding: 'p-4', color: 'text-red-500' } })
export const Button = (props: { label: string }) => <button className={tx.className(styles.base)}>{props.label}</button>
`,
    'src/card.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { padding: 'p-6' }, on: { backgroundColor: 'bg-sky-100' } })
export const card = (on: boolean) => tx.className(styles.base, on && styles.on)
`,
    'src/panel.ts': `import { tx } from '@tailwind-x/core'

const styles = tx.create({ base: { margin: 'm-2' } })
export const panel = (xstyle?: unknown) => tx.className(styles.base, xstyle)
`,
    'src/index.ts': `export { Button } from './button.js'
export { card } from './card.js'
`,
    'package.json': JSON.stringify({
        name: '@acme/ui',
        version: '1.2.3',
        dependencies: { '@tailwind-x/runtime': '^1.0.0' },
    }),
}

async function tx(
    args: readonly string[],
    cwd: string,
    transactionOf?: (root: string) => OutputTransaction
) {
    const out: string[] = []
    const code = await new CliProgram(
        {
            version: '0.0.0',
            io: {
                stdout: (text) => out.push(text),
                stderr: (text) => out.push(text),
            },
            cwd,
            // The pretty text (its `packaged` lines) without a terminal: on a terminal, pretty is the TUI.
            env: { TX_FORMAT: 'pretty' },
            isTTY: false,
            startSession: (options) => Session.start(options),
        },
        transactionOf === undefined
            ? DEFAULT_COMMANDS
            : [
                  ...DEFAULT_COMMANDS.filter(
                      (command) => !(command instanceof PackageCommand)
                  ),
                  new PackageCommand(
                      [new LinkedPackageTarget(), new PrecompiledTarget()],
                      transactionOf
                  ),
              ]
    ).run(args)
    return { code, out: out.join('') }
}

/** Every file of a directory, relative, with its text. */
function tree(directory: string): Record<string, string> {
    const out: Record<string, string> = {}
    for (const file of fs
        .readdirSync(directory, { recursive: true, encoding: 'utf8' })
        .sort())
        if (fs.statSync(path.join(directory, file)).isFile())
            out[file.split(path.sep).join('/')] = fs.readFileSync(
                path.join(directory, file),
                'utf8'
            )
    return out
}

for (const edge of EDGES)
    describe(`tx package on Tailwind ${edge}`, () => {
        test('precompiled: marked foundation, additive module CSS, JavaScript without tx, routes, TX1908', async () => {
            const root = edgeProject(edge, LIBRARY)
            const run = await tx(
                configuredPackage(root, { precompiled: 'dist/tx' }),
                root
            )
            assert.equal(run.code, 0, run.out)
            assert.match(
                run.out,
                /^packaged app: sha256:[0-9a-f]{64} -> dist\/tx\/\.tx-source\/app$/mu
            )
            assert.match(run.out, /warning TX1908: .*underline/u)
            const files = tree(path.join(root, 'dist/tx'))
            assert.deepEqual(Object.keys(files), [
                '.tx-source/app/foundation.css',
                '.tx-source/app/src/button.css',
                '.tx-source/app/src/button.jsx',
                '.tx-source/app/src/card.css',
                '.tx-source/app/src/card.js',
                '.tx-source/app/src/index.js',
                '.tx-source/app/src/panel.css',
                '.tx-source/app/src/panel.js',
                'tx-build.json',
            ])
            const marker = '/*! tx-precompiled @acme/ui@1.2.3 */\n'
            const foundation = files['.tx-source/app/foundation.css']!
            assert.ok(foundation.startsWith(marker))
            assert.match(foundation, /box-sizing/u)
            assert.doesNotMatch(foundation, /\.p-4|\.underline/u)
            const button = files['.tx-source/app/src/button.css']!
            assert.ok(button.startsWith(marker))
            assert.match(button, /\.p-4/u)
            assert.match(button, /\.text-red-500/u)
            assert.doesNotMatch(button, /box-sizing|\.p-6/u)
            const jsx = files['.tx-source/app/src/button.jsx']!
            assert.match(
                jsx,
                /^import "\.\.\/foundation\.css";\nimport "\.\/button\.css";\n/u
            )
            assert.match(jsx, /<button className=\{?"p-4 text-red-500"\}?>/u)
            assert.doesNotMatch(
                jsx,
                /tailwind-x|@tailwind-x\/runtime|: \{ label: string \}/u,
                'static: no runtime'
            )
            assert.match(
                files['.tx-source/app/src/panel.js']!,
                /from "@tailwind-x\/runtime/u,
                'a dynamic xstyle merges at run time'
            )
            const index = files['.tx-source/app/src/index.js']!
            assert.match(index, /from "\.\/button\.jsx"/u)
            assert.match(index, /from "\.\/card\.js"/u)
            assert.doesNotMatch(
                index,
                /\.css/u,
                'a module that applies no class imports no CSS'
            )
            for (const [file, text] of Object.entries(files)) {
                assert.ok(
                    !text.includes(root),
                    `${file} names no absolute path`
                )
                assert.ok(
                    !text.includes(path.basename(root)),
                    `${file} names no root basename`
                )
            }
            const build = JSON.parse(files['tx-build.json']!)
            assert.equal(build.entries[0].directory, '.tx-source/app')
            assert.deepEqual(
                build.entries[0].modules.map(
                    (module: { moduleId: string }) => module.moduleId
                ),
                [
                    'src/button.tsx',
                    'src/card.ts',
                    'src/index.ts',
                    'src/panel.ts',
                ]
            )
        }, 180_000)

        test('precompiled: runtime imports without the runtime declared are TX1906, and nothing is published', async () => {
            const root = edgeProject(edge, {
                ...LIBRARY,
                'package.json': JSON.stringify({
                    name: '@acme/ui',
                    version: '1.2.3',
                }),
            })
            const run = await tx(
                configuredPackage(root, { precompiled: 'dist/tx' }),
                root
            )
            assert.equal(run.code, 1, run.out)
            assert.match(run.out, /error TX1906: /u)
            assert.equal(fs.existsSync(path.join(root, 'dist/tx')), false)
        }, 180_000)

        test('precompiled: authored CSS reading a TX token variable is TX1601 naming it, and nothing is published', async () => {
            const root = edgeProject(edge, {
                ...LIBRARY,
                'src/styles.css':
                    '@import "tailwindcss";\n.acme-panel {\n    background: var(--color-surface);\n}\n',
                'src/tokens.ts': `import { tx } from '@tailwind-x/core'\n\nexport const tokens = tx.defineTokens({ color: { surface: tx.token() } })\n`,
                'src/theme.ts': `import { tx } from '@tailwind-x/core'\nimport { tokens } from './tokens.js'\n\nexport const appTheme = tx.createTheme(tokens, { color: { surface: ['#fafafa', '#0b0b0b'] } })\n`,
                'src/panel.ts': `import { tx } from '@tailwind-x/core'\nimport { tokens } from './tokens.js'\n\nconst surface = tx.style({ backgroundColor: tokens.color.surface })\nexport const panel = tx.className(surface)\n`,
            })
            const run = await tx(
                configuredPackage(root, { precompiled: 'dist/tx' }),
                root
            )
            assert.equal(run.code, 1, run.out)
            assert.match(
                run.out,
                /error TX1601: Authored CSS of entry app reads TX token variables --color-surface;/u
            )
            assert.equal(fs.existsSync(path.join(root, 'dist/tx')), false)
        }, 180_000)

        test('both targets in one run: one transaction, the linked index replaced after every other file', async () => {
            const root = edgeProject(edge, LIBRARY)
            const order: string[] = []
            const transactionOf = (at: string) =>
                new OutputTransaction(at, (phase, file) => {
                    if (phase === 'replace')
                        order.push(
                            path.relative(at, file).split(path.sep).join('/')
                        )
                })
            const out: string[] = []
            const code = await new CliProgram(
                {
                    version: '0.0.0',
                    io: {
                        stdout: (text) => out.push(text),
                        stderr: (text) => out.push(text),
                    },
                    cwd: root,
                    env: {},
                    isTTY: false,
                    startSession: (options) => Session.start(options),
                },
                [
                    ...DEFAULT_COMMANDS.filter(
                        (command) => !(command instanceof PackageCommand)
                    ),
                    new PackageCommand(
                        [new LinkedPackageTarget(), new PrecompiledTarget()],
                        transactionOf
                    ),
                ]
            ).run(
                // In UTF-8 order the index would sort before the precompiled files.
                configuredPackage(root, {
                    linked: 'out/a',
                    precompiled: 'out/z',
                })
            )
            assert.equal(code, 0, out.join(''))
            assert.ok(
                order.some((file) => file.startsWith('out/a/app.modules/'))
            )
            assert.ok(
                order.some((file) => file.startsWith('out/z/')),
                'one transaction holds both targets'
            )
            assert.equal(order.at(-1), 'out/a/app.txm', order.join('\n'))
            assert.equal(
                order.filter((file) => file === 'out/a/app.txm').length,
                1
            )
        }, 300_000)

        test('both targets: two absolute roots give identical bytes (I11)', async () => {
            const first = edgeProject(edge, LIBRARY)
            const second = edgeProject(edge, LIBRARY)
            const targets = {
                linked: 'out/linked',
                precompiled: 'out/precompiled',
            }
            for (const root of [first, second])
                assert.equal(
                    (await tx(configuredPackage(root, targets), root)).code,
                    0
                )
            for (const target of ['linked', 'precompiled']) {
                assert.deepEqual(
                    tree(path.join(first, `out/${target}`)),
                    tree(path.join(second, `out/${target}`)),
                    target
                )
            }
        }, 300_000)
    })

test("on Tailwind 4.3.5, @source inline() classes are the app build's: not in the foundation", async () => {
    const root = edgeProject('4.3.5', {
        ...LIBRARY,
        'src/styles.css': '@import "tailwindcss";\n@source inline("italic");\n',
    })
    const run = await tx(
        configuredPackage(root, { precompiled: 'dist/tx' }),
        root
    )
    assert.equal(run.code, 0, run.out)
    assert.doesNotMatch(
        fs.readFileSync(
            path.join(root, 'dist/tx/.tx-source/app/foundation.css'),
            'utf8'
        ),
        /\.italic/u
    )
}, 180_000)

test('tx package reports its committed entry and a warning when releasing the publisher lock fails', async () => {
    const root = edgeProject('4.3.5', LIBRARY)
    const directory = path.join(root, 'dist/tx')
    const lock = path.join(directory, '.tx-publish.lock')
    class ReleaseFault extends OutputTransaction {
        override async commit() {
            const result = await super.commit()
            fs.chmodSync(directory, 0o555)
            return result
        }
    }
    try {
        const result = await tx(
            configuredPackage(root, { linked: 'dist/tx' }),
            root,
            (at) => new ReleaseFault(at)
        )
        assert.equal(result.code, 0, result.out)
        const index = JSON.parse(
            fs.readFileSync(path.join(directory, 'app.txm'), 'utf8')
        )
        assert.ok(
            result.out.includes(
                `packaged app: ${index.manifestDigest} -> dist/tx/app.txm`
            )
        )
        assert.match(
            result.out,
            /warning TX1611: package publication committed; cannot release package publication lock/u
        )
        assert.ok(fs.existsSync(lock))
    } finally {
        if (fs.existsSync(directory)) fs.chmodSync(directory, 0o755)
        if (fs.existsSync(lock)) fs.rmdirSync(lock)
    }
}, 180_000)

describe('tx package, the linked target', () => {
    function keyed(key: string, file: string): string {
        return edgeProject('4.3.5', {
            ...LIBRARY,
            'tx.config.ts': LIBRARY['tx.config.ts'].replace(
                '    entries: {',
                `    packagesPolicy: { signing: { keyId: 'release', privateKeyFile: ${JSON.stringify(file)} } },\n    entries: {`
            ),
            'keys/release.pem': key,
        })
    }

    test('the index and its digest; a signed index carries its signature', async () => {
        const pem = generateKeyPairSync('ed25519').privateKey.export({
            type: 'pkcs8',
            format: 'pem',
        }) as string
        const root = keyed(pem, 'keys/release.pem')
        const run = await tx(
            configuredPackage(root, { linked: 'dist/tx' }),
            root
        )
        assert.equal(run.code, 0, run.out)
        const index = JSON.parse(
            fs.readFileSync(path.join(root, 'dist/tx/app.txm'), 'utf8')
        )
        assert.match(
            run.out,
            new RegExp(
                `^packaged app: ${index.manifestDigest} -> dist/tx/app\\.txm$`,
                'mu'
            )
        )
        assert.equal(index.package, '@acme/ui')
        assert.equal(index.signature.keyId, 'release')
        assert.ok(
            fs.existsSync(
                path.join(root, 'dist/tx', index.sidecars.metadata.file)
            )
        )
    }, 180_000)

    test('a signing key outside the project is TX0004 and a key that is not Ed25519 TX1606, before any write', async () => {
        const rsa = generateKeyPairSync('rsa', {
            modulusLength: 2048,
        }).privateKey.export({
            type: 'pkcs8',
            format: 'pem',
        }) as string
        const outside = keyed(rsa, '../release.pem')
        const escape = await tx(
            configuredPackage(outside, { linked: 'dist/tx' }),
            outside
        )
        assert.equal(escape.code, 1)
        assert.match(
            escape.out,
            /error TX0004: packagesPolicy\.signing\.privateKeyFile \.\.\/release\.pem is outside/u
        )
        assert.equal(fs.existsSync(path.join(outside, 'dist')), false)
        const wrong = keyed(rsa, 'keys/release.pem')
        const refused = await tx(
            configuredPackage(wrong, { linked: 'dist/tx' }),
            wrong
        )
        assert.equal(refused.code, 1)
        assert.match(refused.out, /error TX1606: /u)
        assert.equal(fs.existsSync(path.join(wrong, 'dist')), false)
    }, 180_000)
})
