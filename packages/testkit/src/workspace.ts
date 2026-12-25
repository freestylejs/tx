/**
 * The workspace's package architecture (architecture §5): every package that may exist, whether
 * it is published, and which workspace packages it may depend on. Dependencies point down; nothing depends on the test
 * kit. A package directory is created when its milestone gives it code (`node scripts/workspace.mjs <dir>`).
 */
export interface WorkspacePackage {
    readonly name: string
    readonly dir: string
    readonly published: boolean
    readonly description: string
    readonly dependsOn: readonly string[]
}

export const WORKSPACE_PACKAGES: readonly WorkspacePackage[] = [
    {
        name: '@tailwind-x/runtime',
        dir: 'runtime',
        published: true,
        description:
            'The small runtime of Tailwind-X: merge, recipe and theme kernels for dynamic styles',
        dependsOn: [],
    },
    {
        name: '@tailwind-x/model',
        dir: 'model',
        published: false,
        description:
            'Pure rules and records: keys, knowledge and class-fact derivation, cells, diagnostics, schemas',
        dependsOn: ['@tailwind-x/runtime'],
    },
    {
        name: '@tailwind-x/tailwind',
        dir: 'tailwind',
        published: false,
        description:
            'The only code that runs Tailwind, Oxide, plugins and tx.config: the user-code host',
        dependsOn: ['@tailwind-x/model'],
    },
    {
        name: '@tailwind-x/frontend',
        dir: 'frontend',
        published: false,
        description: 'Closed static evaluation of one source file',
        dependsOn: ['@tailwind-x/model'],
    },
    {
        name: '@tailwind-x/compiler',
        dir: 'compiler',
        published: false,
        description:
            'TX semantics per entry: style graph, contracts, tokens, recipes, linking, residual edits',
        dependsOn: [
            '@tailwind-x/model',
            '@tailwind-x/runtime',
            '@tailwind-x/frontend',
        ],
    },
    {
        name: '@tailwind-x/typegen',
        dir: 'typegen',
        published: false,
        description: 'The .tx/ declarations',
        dependsOn: ['@tailwind-x/model', '@tailwind-x/compiler'],
    },
    {
        name: '@tailwind-x/session',
        dir: 'session',
        published: false,
        description:
            'Revision owner: pipeline, store, resolver child, transaction, deltas, ports',
        dependsOn: [
            '@tailwind-x/model',
            '@tailwind-x/runtime',
            '@tailwind-x/tailwind',
            '@tailwind-x/frontend',
            '@tailwind-x/compiler',
            '@tailwind-x/typegen',
        ],
    },
    {
        name: '@tailwind-x/hosts',
        dir: 'hosts',
        published: false,
        description: 'Vite live and Frame, webpack, Next, PostCSS',
        dependsOn: ['@tailwind-x/session', '@tailwind-x/model'],
    },
    {
        name: '@tailwind-x/cli',
        dir: 'cli',
        published: false,
        description: 'Commands, reports and the TUI',
        dependsOn: ['@tailwind-x/session', '@tailwind-x/model'],
    },
    {
        name: '@tailwind-x/eslint',
        dir: 'eslint',
        published: false,
        description: 'The lint rule',
        dependsOn: ['@tailwind-x/frontend', '@tailwind-x/model'],
    },
    {
        name: '@tailwind-x/core',
        dir: 'core',
        published: true,
        description:
            'Typed Tailwind CSS styles for TypeScript, compiled at build time by your own Tailwind',
        dependsOn: [
            '@tailwind-x/runtime',
            '@tailwind-x/model',
            // The bundle ships the user-code host child's entry (dist/child/main.js).
            '@tailwind-x/tailwind',
            '@tailwind-x/session',
            '@tailwind-x/hosts',
            '@tailwind-x/cli',
            '@tailwind-x/eslint',
        ],
    },
    {
        name: '@tailwind-x/testkit',
        dir: 'testkit',
        published: false,
        description:
            'Private test kit: recorded evidence, RecordedTailwindHost, edge installs, harnesses',
        // Package tests use the kit (as a dev dependency), so it depends on nothing above the model: no cycle.
        dependsOn: ['@tailwind-x/model'],
    },
]

/** The architecture entry of a package name, or `undefined` when the architecture has no such package. */
export function workspacePackage(name: string): WorkspacePackage | undefined {
    return WORKSPACE_PACKAGES.find((entry) => entry.name === name)
}

/** The scope of the repository's private apps (`app/<dir>`), such as the playground. */
export const APP_SCOPE = '@tx-app/'

/**
 * The workspace packages an app may depend on: the two published packages, as a user installs them. An app may depend on
 * any external package; no other private package, and no file under `packages/`.
 */
export const APP_WORKSPACE_DEPENDENCIES: readonly string[] = [
    '@tailwind-x/core',
    '@tailwind-x/runtime',
]

/** The scope of the example apps' package names (`examples/<dir>`). */
export const EXAMPLE_SCOPE = '@tx-examples/'

/**
 * The workspace packages an example app may depend on (architecture §5): the two published packages, as a user installs them.
 * It may also depend on other examples (`@tx-examples/*`) and on any external package; no other private package, and no
 * file under `packages/`.
 */
export const EXAMPLE_WORKSPACE_DEPENDENCIES: readonly string[] = [
    '@tailwind-x/core',
    '@tailwind-x/runtime',
]
