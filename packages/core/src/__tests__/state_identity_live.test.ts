/**
 * An entry's `resolvedStateDigest` names what its Tailwind state read, not how the files were looked up (architecture §7: the
 * summary digest covers the project's reads by content, without paths; session reference B3). A project that inherits
 * `tailwindcss` and `@tailwindcss/oxide` from an ancestor `node_modules`, the same project with the same packages linked
 * locally, and its copy elsewhere load the same state. A real change of what the state reads still moves the digest:
 * a dependency's bytes, a stylesheet's theme, the values of the variables a plugin reads, and the policy for the
 * policy digest.
 *
 * The inherited Oxide manifest is looked up by an absolute path outside the project, the local one by a project-relative
 * path, and the installed manifests by their real paths. The layout tests install a copy of Oxide beside two parents,
 * so the inherited lookup sorts before Oxide's real paths under one parent and after them under the other, whatever
 * the temporary directory is; the `lib/` plugin puts a project read between the two spellings.
 */
import assert from 'node:assert/strict'
import {
    cpSync,
    mkdirSync,
    readdirSync,
    realpathSync,
    writeFileSync,
} from 'node:fs'
import path from 'node:path'
import {
    type Edge,
    edgePackage,
    linkPackage,
    type ProjectFiles,
    tempProject,
    writeProjectFiles,
} from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import {
    createDevelopmentBuildSession,
    type TxBuildSessionOptions,
    type TxEntrySnapshot,
} from '../session.ts'

/** The Tailwind release of the consumer fixture below. */
const EDGE: Edge = '4.3.3'
const TAILWIND = 'tailwindcss'
const OXIDE = '@tailwindcss/oxide'
const BOTH = [TAILWIND, OXIDE] as const
const LIVE = { timeout: 600_000 } as const

type Config = TxBuildSessionOptions['config']

const APP: Config = {
    kind: 'object',
    config: { entries: { app: { css: './app.css', include: ['./app.html'] } } },
}

/** The minimal fixture: one manifest, one stylesheet, one page. */
const MINIMAL: ProjectFiles = {
    'package.json': '{"name":"tx-i43-app","type":"module"}\n',
    'app.css': '@import "tailwindcss";\n',
    'app.html': '<div class="p-3"></div>\n',
}

/** A plugin under `lib/`: its absent `lib/package.json` sorts between the two spellings of Oxide's manifest. */
const LIB_PLUGIN: ProjectFiles = {
    'package.json': '{"name":"tx-p6-lib","type":"module"}\n',
    'app.css': '@import "tailwindcss";\n@plugin "./lib/plugin.js";\n',
    'lib/plugin.js':
        "export default ({ addUtilities }) => addUtilities({ '.lib-mark': { color: 'red' } })\n",
    'app.html': '<div class="p-3 lib-mark"></div>\n',
}

/** A consumer's two-entry fixture: a tokenless entry and a token-themed one. */
const TWO_ENTRIES: ProjectFiles = {
    'package.json': '{"name":"tx-p6-two-entries","type":"module"}\n',
    'src/plain/plain.css': "@import 'tailwindcss';\n",
    'src/plain/button.styles.ts': [
        "import { tx } from '@tailwind-x/core'",
        'export const button = tx.create({',
        "    root: { display: 'inline-flex', padding: 'p-4', $dark: { backgroundColor: 'bg-blue-500' } },",
        '})',
        '',
    ].join('\n'),
    'src/themed/themed.css':
        "@import 'tailwindcss';\n@theme {\n    --color-sun: #f5b301;\n}\n",
    'src/themed/tokens.ts': [
        "import { tx } from '@tailwind-x/core/entries/themed'",
        'export const tokens = tx.defineTokens({',
        '    color: { surface: tx.token(), brand: tx.token() },',
        '    spacing: { gutter: tx.token() },',
        '})',
        '',
    ].join('\n'),
    'src/themed/theme.ts': [
        "import { tx } from '@tailwind-x/core/entries/themed'",
        "import { tokens } from './tokens.js'",
        'export const appTheme = tx.createTheme(',
        '    tokens,',
        "    { color: { surface: ['#ffffff', '#111318'], brand: ['#3157e0', '#7d98ff'] }, spacing: { gutter: '1rem' } },",
        "    { defaultMode: 'light' }",
        ')',
        '',
    ].join('\n'),
    'src/themed/panel.styles.ts': [
        "import { tx } from '@tailwind-x/core/entries/themed'",
        "import { tokens } from './tokens.js'",
        'export const panel = tx.create({',
        "    root: { backgroundColor: tokens.color.surface, padding: tokens.spacing.gutter, borderColor: 'border-sun' },",
        '})',
        '',
    ].join('\n'),
}

const TWO_ENTRIES_CONFIG: Config = {
    kind: 'object',
    config: {
        defaultEntry: 'plain',
        entries: {
            plain: {
                css: './src/plain/plain.css',
                include: ['./src/plain/**/*.ts'],
                output: './tx-build/plain.css',
            },
            themed: {
                css: './src/themed/themed.css',
                include: ['./src/themed/**/*.ts'],
                output: './tx-build/themed.css',
                theme: './src/themed/theme.ts#appTheme',
            },
        },
    },
}

/** A fresh directory whose `node_modules` holds the edge's Tailwind and Oxide: the install a project can inherit. */
function installedParent(): string {
    const parent = tempProject({}, 'tx-p6-')
    for (const name of BOTH) linkPackage(parent, name, edgePackage(EDGE, name))
    return parent
}

/** A package's real directory copied to `to`, without its own `node_modules`. */
function copyPackage(from: string, to: string): void {
    const real = realpathSync(from)
    cpSync(real, to, {
        recursive: true,
        dereference: true,
        filter: (file) =>
            !path.relative(real, file).split(path.sep).includes('node_modules'),
    })
}

/** Inherited lookups sort before Oxide's real paths under the first parent and after them under the second. */
const ORDERS = ['a-parent', 'z-parent'] as const

/**
 * The edge's Tailwind, and a copy of its Oxide with the platform packages beside it at `<base>/m-store/node_modules`:
 * Oxide's real paths sort between the two parents (`ORDERS`), wherever the temporary directory is.
 */
class SortedInstall {
    readonly #base = tempProject({}, 'tx-p6-sorted-')
    readonly #oxide: string

    constructor() {
        const edge = path.dirname(edgePackage(EDGE, OXIDE))
        const scope = path.join(this.#base, 'm-store/node_modules/@tailwindcss')
        for (const name of readdirSync(edge))
            if (name === 'oxide' || name.startsWith('oxide-'))
                copyPackage(path.join(edge, name), path.join(scope, name))
        this.#oxide = path.join(scope, 'oxide')
    }

    /** `<base>/<order>`, whose `node_modules` holds both packages: the install a project inherits. */
    parent(order: (typeof ORDERS)[number]): string {
        const parent = path.join(this.#base, order)
        mkdirSync(parent)
        for (const name of BOTH) linkPackage(parent, name, this.#target(name))
        return parent
    }

    /** `files` at `<parent>/<label>`, with `local` packages linked into the project's own `node_modules`. */
    project(
        parent: string,
        label: string,
        files: ProjectFiles,
        local: readonly string[]
    ): string {
        const root = path.join(parent, label)
        writeProjectFiles(root, files)
        for (const name of local) linkPackage(root, name, this.#target(name))
        return root
    }

    #target(name: string): string {
        return name === OXIDE ? this.#oxide : edgePackage(EDGE, name)
    }
}

/** `files` at `<parent>/<label>`, with `local` packages linked into the project's own `node_modules`. */
function projectAt(
    parent: string,
    label: string,
    files: ProjectFiles,
    local: readonly string[]
): string {
    const root = path.join(parent, label)
    writeProjectFiles(root, files)
    for (const name of local) linkPackage(root, name, edgePackage(EDGE, name))
    return root
}

/** Each entry's committed snapshot from a fresh session at `root`. */
async function entriesOf(
    root: string,
    config: Config
): Promise<ReadonlyMap<string, TxEntrySnapshot>> {
    const session = createDevelopmentBuildSession({
        rootDirectory: root,
        config,
        cacheMode: 'bypass',
    })
    try {
        return (await session.start()).snapshot.entries
    } finally {
        await session.dispose()
    }
}

/** Each entry's state digest, by entry id. */
async function statesOf(
    root: string,
    config: Config
): Promise<Record<string, string>> {
    const entries = await entriesOf(root, config)
    return Object.fromEntries(
        [...entries].map(([id, entry]) => [id, entry.resolvedStateDigest])
    )
}

/** The state digests of `files` per layout label, each in its own root. */
async function statesByLayout(
    files: ProjectFiles,
    config: Config,
    layouts: Readonly<Record<string, readonly string[]>>
): Promise<Record<string, Record<string, string>>> {
    const parent = installedParent()
    const found: Record<string, Record<string, string>> = {}
    for (const [label, local] of Object.entries(layouts))
        found[label] = await statesOf(
            projectAt(parent, label, files, local),
            config
        )
    return found
}

/** The state digests of `files` per `<order>/<layout>`, under both orders of a sorted install. */
async function statesInBothOrders(
    files: ProjectFiles,
    config: Config,
    layouts: Readonly<Record<string, readonly string[]>>
): Promise<Record<string, Record<string, string>>> {
    const install = new SortedInstall()
    const found: Record<string, Record<string, string>> = {}
    for (const order of ORDERS) {
        const parent = install.parent(order)
        for (const [label, local] of Object.entries(layouts))
            found[`${order}/${label}`] = await statesOf(
                install.project(parent, label, files, local),
                config
            )
    }
    return found
}

/** `found` with every layout's digests replaced by the first layout's: what equal states give. */
function allLike(
    found: Record<string, Record<string, string>>
): Record<string, Record<string, string>> {
    const first = Object.values(found)[0]
    assert.ok(first !== undefined)
    return Object.fromEntries(Object.keys(found).map((label) => [label, first]))
}

const EDITED_PAGE = '<div class="p-5"></div>\n'

/** The state of a live session at `root` before and after its page's only class changes from `p-3` to `p-5`. */
async function editedLive(root: string): Promise<{
    readonly before: string | undefined
    readonly after: string | undefined
}> {
    const session = createDevelopmentBuildSession({
        rootDirectory: root,
        config: APP,
        cacheMode: 'bypass',
    })
    try {
        const started = await session.start()
        const page = path.join(root, 'app.html')
        writeFileSync(page, EDITED_PAGE)
        const edited = await session.apply({
            changes: [{ kind: 'update', file: page }],
        })
        assert.match(session.css('app'), /\.p-5\s*\{/u)
        return {
            before: started.snapshot.entries.get('app')?.resolvedStateDigest,
            after: edited.snapshot.entries.get('app')?.resolvedStateDigest,
        }
    } finally {
        await session.dispose()
    }
}

describe('the state digest across dependency layouts', () => {
    test(
        'the minimal project’s state is the same inherited, linked locally, or partly either way',
        LIVE,
        async () => {
            const found = await statesInBothOrders(MINIMAL, APP, {
                inherited: [],
                'tailwind-local': [TAILWIND],
                'oxide-local': [OXIDE],
                'both-local': BOTH,
            })
            assert.deepEqual(found, allLike(found))
        }
    )

    test(
        'a project read between the two lookup spellings keeps the state the same',
        LIVE,
        async () => {
            const found = await statesByLayout(LIB_PLUGIN, APP, {
                inherited: [],
                'both-local': BOTH,
            })
            assert.deepEqual(found, allLike(found))
        }
    )

    test(
        'each entry of the consumer’s two-entry fixture keeps its state inherited or linked locally',
        LIVE,
        async () => {
            const found = await statesInBothOrders(
                TWO_ENTRIES,
                TWO_ENTRIES_CONFIG,
                { inherited: [], 'both-local': BOTH }
            )
            assert.deepEqual(
                Object.keys(found['a-parent/inherited'] ?? {}).sort(),
                ['plain', 'themed']
            )
            assert.deepEqual(found, allLike(found))
        }
    )

    test(
        'a locally linked project moved to another directory keeps its state',
        LIVE,
        async () => {
            const here = await statesOf(
                projectAt(tempProject({}, 'tx-p6-a-'), 'app', MINIMAL, BOTH),
                APP
            )
            const there = await statesOf(
                projectAt(tempProject({}, 'tx-p6-b-'), 'moved', MINIMAL, BOTH),
                APP
            )
            assert.deepEqual(there, here)
        }
    )

    test(
        'a candidate-only edit of the inherited tree keeps the state its locally linked copy has',
        LIVE,
        async () => {
            const install = new SortedInstall()
            const found: Record<string, Record<string, string | undefined>> = {}
            const expected: typeof found = {}
            for (const order of ORDERS) {
                const parent = install.parent(order)
                const edited = await editedLive(
                    install.project(parent, 'live', MINIMAL, [])
                )
                const copy = await statesOf(
                    install.project(
                        parent,
                        'materialized',
                        { ...MINIMAL, 'app.html': EDITED_PAGE },
                        BOTH
                    ),
                    APP
                )
                assert.ok(edited.before !== undefined)
                found[order] = { after: edited.after, copy: copy.app }
                expected[order] = { after: edited.before, copy: edited.before }
            }
            assert.deepEqual(found, expected)
        }
    )
})

/** A plugin package `tx-p6-plugin` whose module ends with `marker`, installed at `<dir>/node_modules`. */
function pluginPackage(dir: string, marker: string): string {
    const root = path.join(dir, 'node_modules/tx-p6-plugin')
    writeProjectFiles(root, {
        'package.json':
            '{"name":"tx-p6-plugin","version":"1.0.0","type":"module","exports":"./index.js"}\n',
        'index.js': `export default () => {}\n// ${marker}\n`,
    })
    return root
}

/** A plugin that reads two variables when it loads and gives `env-[first]` and `env-[second]` their values. */
const ENV_PLUGIN: ProjectFiles = {
    'package.json': '{"name":"tx-p6-env","type":"module"}\n',
    'app.css': '@import "tailwindcss";\n@plugin "./plugin.js";\n',
    'plugin.js': [
        'const first = process.env.TX_P6_FIRST',
        'const second = process.env.TX_P6_SECOND',
        'export default ({ matchUtilities }) => {',
        "    matchUtilities({ env: (value) => ({ color: value === 'first' ? first : second }) })",
        '}',
        '',
    ].join('\n'),
    'app.html': '<div class="p-3"></div>\n',
}

/** The state digest of `root` started with the two variables set as given, the environment restored after. */
async function stateWithVariables(
    root: string,
    first: string,
    second: string
): Promise<string | undefined> {
    const saved = [process.env.TX_P6_FIRST, process.env.TX_P6_SECOND]
    process.env.TX_P6_FIRST = first
    process.env.TX_P6_SECOND = second
    try {
        return (await statesOf(root, APP)).app
    } finally {
        restore('TX_P6_FIRST', saved[0])
        restore('TX_P6_SECOND', saved[1])
    }
}

function restore(name: string, value: string | undefined): void {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
}

describe('what still moves the state', () => {
    test('a dependency with other bytes moves the state', LIVE, async () => {
        const parent = installedParent()
        const files: ProjectFiles = {
            ...MINIMAL,
            'app.css': '@import "tailwindcss";\n@plugin "tx-p6-plugin";\n',
        }
        const states: (string | undefined)[] = []
        for (const marker of ['one', 'two']) {
            const root = projectAt(parent, marker, files, [])
            linkPackage(
                root,
                'tx-p6-plugin',
                pluginPackage(path.join(parent, `store-${marker}`), marker)
            )
            states.push((await statesOf(root, APP)).app)
        }
        assert.ok(states[0] !== undefined)
        assert.notEqual(states[1], states[0])
    })

    test('a stylesheet’s theme value moves the state', LIVE, async () => {
        const parent = installedParent()
        const states: (string | undefined)[] = []
        for (const color of ['#f5b301', '#f5b302'])
            states.push(
                (
                    await statesOf(
                        projectAt(
                            parent,
                            color.slice(1),
                            {
                                ...MINIMAL,
                                'app.css':
                                    '@import "tailwindcss";\n@import "./theme.css";\n',
                                'theme.css': `@theme {\n    --color-sun: ${color};\n}\n`,
                            },
                            []
                        ),
                        APP
                    )
                ).app
            )
        assert.ok(states[0] !== undefined)
        assert.notEqual(states[1], states[0])
    })

    test(
        'swapping the values of two variables a plugin reads moves the state',
        LIVE,
        async () => {
            const root = projectAt(installedParent(), 'app', ENV_PLUGIN, [])
            const before = await stateWithVariables(root, '#123456', '#654321')
            const swapped = await stateWithVariables(root, '#654321', '#123456')
            assert.ok(before !== undefined)
            assert.notEqual(swapped, before)
        }
    )

    test('an edited source pattern moves the policy digest', LIVE, async () => {
        const root = projectAt(installedParent(), 'app', MINIMAL, [])
        const policyOf = async (include: readonly string[]) =>
            (
                await entriesOf(root, {
                    kind: 'object',
                    config: {
                        entries: { app: { css: './app.css', include } },
                    },
                })
            ).get('app')?.inputGraph.policyDigest
        const before = await policyOf(['./app.html'])
        const after = await policyOf(['./app.html', './more.html'])
        assert.ok(before !== undefined)
        assert.notEqual(after, before)
    })
})
