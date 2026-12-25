/**
 * The CSS outputs a config wrote before and no entry of it writes now go with its next successful `tx build` (live
 * tier, both Tailwind edges): a renamed `output`, a removed entry. What stays: a file changed since, one another config
 * published, one behind a symbolic link, one the build itself reads, and everything when the build fails, builds some
 * entries only (`--entry`), or the command is `tx check` or `tx prepare`.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createDevelopmentBuildSession, Session } from '@tailwind-x/session'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { configuredPackage } from './support/package_config.ts'
import { CliProgram } from '../program.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

interface EntryConfig {
    readonly css: string
    readonly include: readonly string[]
    readonly output: string
}

const entryOf = (id: string, output = `./out/${id}.css`): EntryConfig => ({
    css: `./src/${id}.css`,
    include: [`./src/${id}/**/*.ts`],
    output,
})

const configText = (
    entries: Readonly<Record<string, EntryConfig>>,
    typegen = '.tx'
) =>
    `export default ${JSON.stringify({ entries, typegen: { output: typegen } })}\n`

function style(id: string, candidate: string): string {
    return `import { tx } from '@tailwind-x/core/entries/${id}'\nexport const s = tx.style({ padding: '${candidate}' })\n`
}

function project(edge: Edge): string {
    return fs.realpathSync(
        edgeProject(edge, {
            '.git/HEAD': 'ref: refs/heads/main\n',
            'tx.config.ts': configText({
                app: entryOf('app'),
                admin: entryOf('admin'),
            }),
            'src/app.css': '@import "tailwindcss";\n',
            'src/admin.css': '@import "tailwindcss";\n',
            'src/app/a.ts': style('app', 'p-4'),
            'src/admin/b.ts': style('admin', 'p-2'),
        })
    )
}

async function tx(cwd: string, ...args: string[]) {
    const out: string[] = []
    const code = await new CliProgram({
        version: '0.0.0',
        io: {
            stdout: (text) => out.push(text),
            stderr: (text) => out.push(text),
        },
        cwd,
        env: {},
        isTTY: false,
        startSession: (options) => Session.start(options),
    }).run([...args, '--format', 'line'])
    return { code, out: out.join('') }
}

async function ok(cwd: string, ...args: string[]): Promise<void> {
    const run = await tx(cwd, ...args)
    assert.equal(run.code, 0, run.out)
}

const write = (root: string, file: string, text: string) =>
    fs.writeFileSync(path.join(root, file), text)

const CONSUMER = 'tx.consumer.config.ts'

/** One revision of the consumer config, as a host that serves its CSS commits it, with any use of the cache. */
async function serve(
    root: string,
    cacheMode: 'read-write' | 'read-only' | 'bypass'
): Promise<void> {
    const session = createDevelopmentBuildSession({
        rootDirectory: root,
        config: { kind: 'file', file: CONSUMER },
        cacheMode,
    })
    try {
        await session.start()
    } finally {
        await session.dispose()
    }
}

const outputs = (root: string, directory = 'out'): string[] =>
    fs.existsSync(path.join(root, directory))
        ? fs.readdirSync(path.join(root, directory)).sort()
        : []

for (const edge of EDGES)
    describe(
        `former CSS outputs on Tailwind ${edge}`,
        { timeout: 180_000 },
        () => {
            test('a renamed output removes the old file, a removed entry its CSS, with the directories left empty', async () => {
                const root = project(edge)
                await ok(root, 'build')
                assert.deepEqual(outputs(root), ['admin.css', 'app.css'])
                write(
                    root,
                    'tx.config.ts',
                    configText({
                        app: entryOf('app', './new/app.css'),
                        admin: entryOf('admin'),
                    })
                )
                await ok(root, 'build')
                assert.deepEqual(outputs(root), ['admin.css'])
                assert.deepEqual(outputs(root, 'new'), ['app.css'])
                write(
                    root,
                    'tx.config.ts',
                    configText({ app: entryOf('app', './new/app.css') })
                )
                fs.rmSync(path.join(root, 'src/admin'), { recursive: true })
                await ok(root, 'build')
                assert.equal(fs.existsSync(path.join(root, 'out')), false)
                assert.deepEqual(outputs(root, 'new'), ['app.css'])
            })

            test('a config that computes its output from the environment keeps every set of one text', async () => {
                const root = project(edge)
                const computed = (note: string) =>
                    write(
                        root,
                        'tx.config.ts',
                        `// ${note}\nconst name = process.env['TX_TEST_BRAND'] ?? 'none'\nexport default { entries: { app: { css: './src/app.css', include: ['./src/app/**/*.ts'], output: \`./brands/\${name}.css\` } } }\n`
                    )
                const build = async (brand: string) => {
                    process.env['TX_TEST_BRAND'] = brand
                    try {
                        await ok(root, 'build')
                    } finally {
                        delete process.env['TX_TEST_BRAND']
                    }
                }
                computed('one')
                await build('a')
                await build('b')
                assert.deepEqual(outputs(root, 'brands'), ['a.css', 'b.css'])
                computed('two')
                await build('a')
                await build('b')
                assert.deepEqual(outputs(root, 'brands'), ['a.css', 'b.css'])
                computed('three')
                await build('c')
                assert.deepEqual(outputs(root, 'brands'), ['c.css'])
            })

            test('two entries that swap outputs keep both files', async () => {
                const root = project(edge)
                await ok(root, 'build')
                write(
                    root,
                    'tx.config.ts',
                    configText({
                        app: entryOf('app', './out/admin.css'),
                        admin: entryOf('admin', './out/app.css'),
                    })
                )
                await ok(root, 'build')
                assert.deepEqual(outputs(root), ['admin.css', 'app.css'])
                assert.match(
                    fs.readFileSync(path.join(root, 'out/admin.css'), 'utf8'),
                    /\.p-4/u
                )
            })

            test('a file changed since, one behind a symbolic link and files TX did not write stay', async () => {
                const root = project(edge)
                await ok(root, 'build')
                write(root, 'out/app.css', '/* mine */\n')
                write(root, 'out/other.css', '/* never TX’s */\n')
                fs.renameSync(
                    path.join(root, 'out/admin.css'),
                    path.join(root, 'kept-admin.css')
                )
                fs.symlinkSync(
                    path.join(root, 'kept-admin.css'),
                    path.join(root, 'out/admin.css')
                )
                write(
                    root,
                    'tx.config.ts',
                    configText({
                        app: entryOf('app', './new/app.css'),
                        admin: entryOf('admin', './new/admin.css'),
                    })
                )
                await ok(root, 'build')
                assert.deepEqual(outputs(root), [
                    'admin.css',
                    'app.css',
                    'other.css',
                ])
                assert.equal(
                    fs.readFileSync(path.join(root, 'out/app.css'), 'utf8'),
                    '/* mine */\n'
                )
                assert.ok(fs.existsSync(path.join(root, 'kept-admin.css')))
                // What changed hands is no longer TX's: putting the old bytes back does not make it so.
                fs.copyFileSync(
                    path.join(root, 'new/app.css'),
                    path.join(root, 'out/app.css')
                )
                await ok(root, 'build')
                assert.ok(fs.existsSync(path.join(root, 'out/app.css')))
            })

            test('an output directory that became a link is not followed', async () => {
                const root = project(edge)
                await ok(root, 'build')
                fs.renameSync(path.join(root, 'out'), path.join(root, 'real'))
                fs.symlinkSync(
                    path.join(root, 'real'),
                    path.join(root, 'out'),
                    'junction'
                )
                write(
                    root,
                    'tx.config.ts',
                    configText({ app: entryOf('app', './new/app.css') })
                )
                fs.rmSync(path.join(root, 'src/admin'), { recursive: true })
                await ok(root, 'build')
                assert.deepEqual(outputs(root, 'real'), [
                    'admin.css',
                    'app.css',
                ])
            })

            test('a failed build, tx check and tx prepare remove nothing; the next successful build does', async () => {
                const root = project(edge)
                await ok(root, 'check')
                await ok(root, 'check', '--no-cache')
                await ok(root, 'prepare')
                assert.equal(
                    fs.existsSync(path.join(root, '.tx/.internal')),
                    false
                )
                await ok(root, 'build')
                write(
                    root,
                    'tx.config.ts',
                    configText({
                        app: entryOf('app', './new/app.css'),
                        admin: entryOf('admin'),
                    })
                )
                await ok(root, 'prepare')
                await ok(root, 'check')
                assert.deepEqual(outputs(root), ['admin.css', 'app.css'])
                write(root, 'src/app/a.ts', style('app', 'm-4'))
                const failed = await tx(root, 'build')
                assert.equal(failed.code, 1, failed.out)
                assert.deepEqual(outputs(root), ['admin.css', 'app.css'])
                // A commit that fails after the compile removes nothing either.
                write(root, 'src/app/a.ts', style('app', 'p-4'))
                fs.writeFileSync(path.join(root, 'new'), 'not a directory\n')
                const refused = await tx(root, 'build')
                assert.equal(refused.code, 1, refused.out)
                assert.deepEqual(outputs(root), ['admin.css', 'app.css'])
                fs.rmSync(path.join(root, 'new'))
                await ok(root, 'build', '--no-cache')
                assert.deepEqual(outputs(root), ['admin.css'])
            })

            test('a build of some entries removes nothing; the next build of every entry does', async () => {
                const root = project(edge)
                await ok(root, 'build')
                write(
                    root,
                    'tx.config.ts',
                    configText({
                        app: entryOf('app', './new/app.css'),
                        admin: entryOf('admin', './new/admin.css'),
                    })
                )
                await ok(root, 'build', '--entry', 'app')
                assert.deepEqual(outputs(root), ['admin.css', 'app.css'])
                assert.deepEqual(outputs(root, 'new'), ['app.css'])
                await ok(root, 'build')
                assert.deepEqual(outputs(root), [])
                assert.deepEqual(outputs(root, 'new'), ['admin.css', 'app.css'])
            })

            test('a former output the entry’s own stylesheet imports stays, and goes once it does not', async () => {
                const root = project(edge)
                await ok(root, 'build')
                const text = '@import "tailwindcss";\n'
                write(root, 'src/app.css', `${text}@import "../out/app.css";\n`)
                write(
                    root,
                    'tx.config.ts',
                    configText({
                        app: entryOf('app', './new/app.css'),
                        admin: entryOf('admin'),
                    })
                )
                await ok(root, 'build')
                await ok(root, 'build')
                assert.deepEqual(outputs(root), ['admin.css', 'app.css'])
                write(root, 'src/app.css', text)
                await ok(root, 'build')
                assert.deepEqual(outputs(root), ['admin.css'])
            })

            test('a former output a module imports for a bundler stays, also with a query, as `.pcss`, from the project root or through the bundler’s config, and goes once it does not', async () => {
                const none: Readonly<
                    Record<string, string | { link: string }>
                > = {}
                for (const [output, specifier, files] of [
                    ['app.css', '../../out/app.css', none],
                    ['app.css', '../../out/app.css?inline', none],
                    ['app.pcss', '../../out/app.pcss', none],
                    // From the project root, as Vite reads it.
                    ['app.css', '/out/app.css?inline', none],
                    // Through the bundler's config, which TX does not read: an alias, a Vite `root` of `out`.
                    ['app.css', '@styles/app.css?inline', none],
                    ['app.css', '/app.css?inline', none],
                    // A Vite `root` of `out`, with a file of the name at the project root; an alias of another name.
                    [
                        'app.css',
                        '/app.css?inline',
                        { 'app.css': '/* a file of the name */\n' },
                    ],
                    ['app.css', '@theme.css', none],
                    // An alias with no extension; one TypeScript's `paths` sends to another stylesheet than the bundler.
                    ['app.css', '@theme', none],
                    [
                        'app.css',
                        '@theme.css',
                        {
                            'default.css': '/* what TypeScript names */\n',
                            'tsconfig.json':
                                '{"compilerOptions":{"module":"esnext","moduleResolution":"bundler","paths":{"@theme.css":["./default.css"]}}}',
                        },
                    ],
                    // A workspace package's name, which a bundler's alias can point at its source (the output).
                    [
                        'app.css',
                        '@brand/kit/app.css',
                        {
                            'kit/package.json':
                                '{"exports":{"./*":"./dist/*"}}',
                            'kit/dist/app.css': '/* built */\n',
                            'node_modules/@brand/kit': { link: 'kit' },
                        },
                    ],
                    // A workspace package whose `browser` condition is the output, and its default a module.
                    [
                        'app.css',
                        '@brand/theme',
                        {
                            'out/package.json':
                                '{"exports":{".":{"browser":"./app.css","default":"./index.js"}}}',
                            'out/index.js': 'export {}\n',
                            'node_modules/@brand/theme': { link: 'out' },
                        },
                    ],
                ] as const) {
                    const root = project(edge)
                    for (const [file, text] of Object.entries(files)) {
                        const target = path.join(root, file)
                        fs.mkdirSync(path.dirname(target), { recursive: true })
                        if (typeof text === 'string') write(root, file, text)
                        else fs.symlinkSync(path.join(root, text.link), target)
                    }
                    const styles = () =>
                        outputs(root).filter((file) => /\.p?css$/u.test(file))
                    const configure = (app: string) =>
                        write(
                            root,
                            'tx.config.ts',
                            configText({
                                app: entryOf('app', app),
                                admin: entryOf('admin'),
                            })
                        )
                    configure(`./out/${output}`)
                    await ok(root, 'build')
                    const module = style('app', 'p-4')
                    write(
                        root,
                        'src/app/a.ts',
                        `import '${specifier}'\n${module}`
                    )
                    configure('./new/app.css')
                    await ok(root, 'build')
                    await ok(root, 'build')
                    assert.deepEqual(styles(), ['admin.css', output], specifier)
                    write(root, 'src/app/a.ts', module)
                    await ok(root, 'build')
                    assert.deepEqual(styles(), ['admin.css'], specifier)
                }
            })

            test('what another config imports stays, whatever its extension, for every set that config publishes or a bundler serves', async () => {
                for (const { file, served } of [
                    { file: 'producer.pcss', served: null },
                    { file: 'producer.css', served: 'read-write' },
                    { file: 'producer.css', served: 'read-only' },
                    { file: 'producer.css', served: 'bypass' },
                ] as const) {
                    const root = project(edge)
                    const producer = (output: string) =>
                        write(
                            root,
                            'tx.config.ts',
                            configText({
                                app: entryOf('app', `./public/${output}`),
                            })
                        )
                    fs.rmSync(path.join(root, 'src/admin'), {
                        recursive: true,
                    })
                    producer(file)
                    await ok(root, 'build')
                    const plain = '@import "tailwindcss";\n'
                    write(root, 'src/b.css', plain)
                    write(
                        root,
                        'src/a.css',
                        `${plain}@import "../public/${file}";\n`
                    )
                    fs.mkdirSync(path.join(root, 'src/consumer'))
                    write(root, 'src/consumer/c.ts', style('main', 'p-2'))
                    write(
                        root,
                        CONSUMER,
                        `const brand = process.env.TX_TEST_BRAND ?? 'a'
export default { entries: { main: { css: \`./src/\${brand}.css\`, include: ['./src/consumer/**/*.ts'], output: \`./out/\${brand}.css\` } }, typegen: { output: '.tx-consumer' } }
`
                    )
                    const build = async (brand: string) => {
                        process.env['TX_TEST_BRAND'] = brand
                        try {
                            if (served !== null) await serve(root, served)
                            else await ok(root, 'build', '--config', CONSUMER)
                        } finally {
                            delete process.env['TX_TEST_BRAND']
                        }
                    }
                    await build('a')
                    await build('b')
                    producer('renamed.css')
                    await ok(root, 'build')
                    assert.ok(outputs(root, 'public').includes(file), file)
                    await build('a')
                }
            })

            test('a config in a directory below leaves CSS the config above still publishes', async () => {
                const root = project(edge)
                fs.mkdirSync(path.join(root, 'child/src'), { recursive: true })
                write(root, 'child/src/app.css', '@import "tailwindcss";\n')
                write(root, 'child/src/a.ts', style('app', 'p-4'))
                write(root, 'child/package.json', '{"name":"child"}\n')
                fs.symlinkSync(
                    path.join(root, 'node_modules'),
                    path.join(root, 'child/node_modules'),
                    'junction'
                )
                const childConfig = (output: string) =>
                    write(
                        root,
                        'child/tx.config.ts',
                        configText({
                            app: {
                                css: './src/app.css',
                                include: ['./src/**/*.ts'],
                                output,
                            },
                        })
                    )
                const child = path.join(root, 'child')
                childConfig('./public/app.css')
                await ok(child, 'build')
                write(
                    root,
                    'tx.config.ts',
                    configText({
                        app: entryOf('app', './child/public/app.css'),
                        admin: entryOf('admin'),
                    })
                )
                await ok(root, 'build')
                await ok(child, 'build')
                childConfig('./public/renamed.css')
                await ok(child, 'build')
                assert.ok(fs.existsSync(path.join(child, 'public/app.css')))
            })

            test('a package run that fails keeps the former output; one that succeeds removes it', async () => {
                const root = project(edge)
                write(
                    root,
                    'package.json',
                    JSON.stringify({
                        name: '@acme/ui',
                        version: '1.0.0',
                        type: 'module',
                        dependencies: { '@tailwind-x/runtime': '^1.0.0' },
                    })
                )
                const single = (output: string) =>
                    write(
                        root,
                        'tx.config.ts',
                        configText({ app: entryOf('app', output) })
                    )
                const layer =
                    '@layer utilities { .card-shell { padding: 1rem; } }\n'
                fs.rmSync(path.join(root, 'src/admin'), { recursive: true })
                single('./out/app.css')
                await ok(root, 'build')
                single('./new/app.css')
                write(root, 'src/app.css', `@import "tailwindcss";\n${layer}`)
                const pack = () =>
                    configuredPackage(root, { precompiled: 'dist/tx' })
                const failed = await tx(root, ...pack())
                assert.equal(failed.code, 1, failed.out)
                assert.match(failed.out, /TX1905/u)
                assert.deepEqual(outputs(root), ['app.css'])
                write(root, 'src/app.css', '@import "tailwindcss";\n')
                await ok(root, ...pack())
                assert.deepEqual(outputs(root), [])
                assert.deepEqual(outputs(root, 'new'), ['app.css'])
            })

            test('two configs that share a directory keep each other’s files, also one moved between them', async () => {
                for (const typegen of ['.tx', '.tx-admin']) {
                    const root = project(edge)
                    await ok(root, 'build')
                    // `admin` moves to a config of its own, with the same output and the same bytes.
                    write(
                        root,
                        'tx.admin.config.ts',
                        configText({ admin: entryOf('admin') }, typegen)
                    )
                    await ok(root, 'build', '--config', 'tx.admin.config.ts')
                    write(
                        root,
                        'tx.config.ts',
                        configText({ app: entryOf('app') })
                    )
                    await ok(root, 'build')
                    assert.deepEqual(
                        outputs(root),
                        ['admin.css', 'app.css'],
                        typegen
                    )
                    // Each still cleans up after itself.
                    write(
                        root,
                        'tx.admin.config.ts',
                        configText(
                            { admin: entryOf('admin', './out/renamed.css') },
                            typegen
                        )
                    )
                    await ok(root, 'build', '--config', 'tx.admin.config.ts')
                    assert.deepEqual(
                        outputs(root),
                        ['app.css', 'renamed.css'],
                        typegen
                    )
                }
            })

            test('a rename that only changes case keeps the file', async () => {
                const root = project(edge)
                await ok(root, 'build')
                write(
                    root,
                    'tx.config.ts',
                    configText({
                        app: entryOf('app', './out/App.css'),
                        admin: entryOf('admin'),
                    })
                )
                await ok(root, 'build')
                assert.ok(fs.existsSync(path.join(root, 'out/App.css')))
            })
        }
    )
