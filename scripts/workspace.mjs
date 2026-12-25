// Create or refresh workspace packages from the architecture's table (packages/testkit/src/workspace.ts).
//   node scripts/workspace.mjs <dir> [<dir> ...]   create these packages (skeleton files only where missing)
//   node scripts/workspace.mjs                      refresh every existing package's architecture-owned fields
// Architecture-owned fields: name, description, privacy, publishConfig, repository, engines, type, the "." export,
// and the workspace dependencies (the allowed ones that exist on disk). Every other field a package sets is kept.
import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { WORKSPACE_PACKAGES } from '../packages/testkit/src/workspace.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const packagesDir = path.join(root, 'packages')
const ENGINES = { node: '^22.18.0 || ^24.11.0 || >=26.0.0' }
const REPO = 'git+https://github.com/freestylejs/tx.git'

const TESTKIT = '@tailwind-x/testkit'
const json = (value) => `${JSON.stringify(value, null, 4)}\n`
const writeIfMissing = (file, text) => {
    if (existsSync(file)) return
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
}

const requested = process.argv.slice(2)
for (const dir of requested) {
    if (!WORKSPACE_PACKAGES.some((entry) => entry.dir === dir)) {
        throw new Error(
            `packages/${dir} is not a package of the architecture (packages/testkit/src/workspace.ts)`
        )
    }
    mkdirSync(path.join(packagesDir, dir, 'src'), { recursive: true })
}

const isPublished = (dep) =>
    WORKSPACE_PACKAGES.find((p) => p.name === dep)?.published === true

const existing = new Set(
    readdirSync(packagesDir, { withFileTypes: true })
        .filter(
            (entry) =>
                entry.isDirectory() &&
                WORKSPACE_PACKAGES.some((p) => p.dir === entry.name)
        )
        .map((entry) => entry.name)
)

for (const entry of WORKSPACE_PACKAGES) {
    if (!existing.has(entry.dir)) continue
    const base = path.join(packagesDir, entry.dir)
    const manifestPath = path.join(base, 'package.json')
    const previous = existsSync(manifestPath)
        ? JSON.parse(readFileSync(manifestPath, 'utf8'))
        : {}
    const external = Object.fromEntries(
        Object.entries(previous.dependencies ?? {}).filter(
            ([dep]) => !dep.startsWith('@tailwind-x/')
        )
    )
    const present = entry.dependsOn.filter((dep) =>
        existing.has(WORKSPACE_PACKAGES.find((p) => p.name === dep)?.dir ?? '')
    )
    // A published package installs only published packages; it bundles the
    // private ones it depends on (architecture §5), so they are build-time only.
    const workspace = Object.fromEntries(
        present
            .filter((dep) => !entry.published || isPublished(dep))
            .map((dep) => [dep, 'workspace:*'])
    )
    const bundled = Object.fromEntries(
        present
            .filter((dep) => entry.published && !isPublished(dep))
            .map((dep) => [dep, 'workspace:*'])
    )
    // Tests may use the test kit (edge installs, fixtures); nothing depends on it at run time.
    const externalDev = Object.fromEntries(
        Object.entries(previous.devDependencies ?? {}).filter(
            ([dep]) => dep === TESTKIT || !dep.startsWith('@tailwind-x/')
        )
    )
    const {
        publishConfig: _drop,
        devDependencies: _dev,
        private: _private,
        ...rest
    } = previous
    const manifest = {
        name: entry.name,
        version: previous.version ?? '0.0.0',
        description: entry.description,
        license: 'MIT',
        author: 'freestyle',
        type: 'module',
        sideEffects: previous.sideEffects ?? false,
        ...rest,
        // `changeset publish` skips a private package: only the unpublished ones are private.
        ...(entry.published
            ? { publishConfig: { access: 'public' } }
            : { private: true }),
        repository: {
            type: 'git',
            url: REPO,
            directory: `packages/${entry.dir}`,
        },
        engines: ENGINES,
        files: previous.files ?? ['dist'],
        exports: {
            ...previous.exports,
            '.': {
                '@tailwind-x/source': './src/index.ts',
                types: './dist/index.d.ts',
                default: './dist/index.js',
            },
            './package.json': './package.json',
        },
        scripts: {
            build: 'tsdown',
            'ts:typecheck': 'tsc --noEmit',
            ...previous.scripts,
        },
        dependencies: { ...external, ...workspace },
        ...(Object.keys({ ...externalDev, ...bundled }).length > 0
            ? { devDependencies: { ...externalDev, ...bundled } }
            : {}),
    }
    writeFileSync(manifestPath, json(manifest))
    writeIfMissing(
        path.join(base, 'tsconfig.json'),
        json({
            extends: '../../tsconfig.json',
            include: ['src/**/*'],
            compilerOptions: { rootDir: './src' },
        })
    )
    writeIfMissing(
        path.join(base, 'tsconfig.build.json'),
        json({
            extends: './tsconfig.json',
            exclude: ['src/**/__tests__/**', 'src/**/*.test.*'],
        })
    )
    writeIfMissing(
        path.join(base, 'tsdown.config.ts'),
        `import { defineConfig } from 'tsdown'

export default defineConfig({
    entry: ['src/index.ts'],
    format: ['esm'],
    dts: { generator: 'tsgo', tsconfig: './tsconfig.build.json' },
    fixedExtension: false,
    sourcemap: false,
    target: 'node22',
    clean: true,
    outDir: 'dist',
})
`
    )
}

process.stdout.write(`workspace: ${[...existing].toSorted().join(', ')}\n`)
