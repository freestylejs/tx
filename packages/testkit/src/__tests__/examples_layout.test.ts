// The example apps (architecture §5): private apps of `examples/` that consume only the published packages, and are checked by
// the packed `examples` case of `scripts/verify-package.mjs`.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { EXAMPLE_SCOPE, EXAMPLE_WORKSPACE_DEPENDENCIES } from '../workspace.ts'
import { importsOf } from './support/package_sources.ts'

const repository = path.resolve(import.meta.dirname, '../../../..')
const examplesDir = path.join(repository, 'examples')

interface Manifest {
    readonly name: string
    readonly version: string
    readonly private?: boolean
    readonly type?: string
    readonly dependencies?: Record<string, string>
    readonly devDependencies?: Record<string, string>
    readonly peerDependencies?: Record<string, string>
}

const examples = readdirSync(examplesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)

const manifestOf = (name: string): Manifest =>
    JSON.parse(
        readFileSync(path.join(examplesDir, name, 'package.json'), 'utf8')
    ) as Manifest

const GENERATED = new Set(['node_modules', 'dist', '.tx', 'tx-build', '.turbo'])
const SOURCE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs)$/u

/** Every script source of an example, relative to the repository, without installed or generated files. */
function sourcesOf(name: string): { file: string; text: string }[] {
    const found: { file: string; text: string }[] = []
    const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name)
            if (entry.isDirectory()) {
                if (!GENERATED.has(entry.name)) walk(full)
            } else if (SOURCE.test(entry.name))
                found.push({
                    file: path
                        .relative(repository, full)
                        .split(path.sep)
                        .join('/'),
                    text: readFileSync(full, 'utf8'),
                })
        }
    }
    walk(path.join(examplesDir, name))
    return found
}

const dependenciesOf = (manifest: Manifest): [string, string][] =>
    [
        manifest.dependencies,
        manifest.devDependencies,
        manifest.peerDependencies,
    ].flatMap((field) => Object.entries(field ?? {}))

describe('example apps', () => {
    test('the three examples exist', () => {
        expect(examples.sort()).toEqual(['dashboard', 'design-system', 'react'])
    })

    test('the workspace lists examples/*', () => {
        const workspace = readFileSync(
            path.join(repository, 'pnpm-workspace.yaml'),
            'utf8'
        )
        expect(workspace).toMatch(/^\s*-\s*examples\/\*\s*$/mu)
    })

    test.each(examples)(
        '%s is a private app at version 0.0.0 with a README',
        (name) => {
            const manifest = manifestOf(name)
            expect(manifest.name).toBe(`${EXAMPLE_SCOPE}${name}`)
            expect(manifest.private).toBe(true)
            expect(manifest.version).toBe('0.0.0')
            expect(manifest.type).toBe('module')
            expect(existsSync(path.join(examplesDir, name, 'README.md'))).toBe(
                true
            )
        }
    )

    test.each(examples)(
        '%s depends only on @tailwind-x/core, @tailwind-x/runtime, other examples and external packages',
        (name) => {
            const violations = dependenciesOf(manifestOf(name)).flatMap(
                ([dep, spec]) => {
                    if (EXAMPLE_WORKSPACE_DEPENDENCIES.includes(dep)) return []
                    if (dep.startsWith('@tailwind-x/'))
                        return [`${dep}: a private package`]
                    if (dep.startsWith(EXAMPLE_SCOPE))
                        return examples.includes(
                            dep.slice(EXAMPLE_SCOPE.length)
                        )
                            ? []
                            : [`${dep}: no such example`]
                    return spec.startsWith('workspace:') ||
                        spec.startsWith('link:')
                        ? [`${dep}: ${spec}`]
                        : []
                }
            )
            expect(violations).toEqual([])
        }
    )

    test.each(examples)(
        '%s names the published packages as workspace dependencies (what a user installs)',
        (name) => {
            const manifest = manifestOf(name)
            const specs = Object.fromEntries(dependenciesOf(manifest))
            expect(specs['@tailwind-x/core']).toBe('workspace:^')
            // A design system with static styles only could drop the runtime; these examples all keep dynamic ones.
            expect(specs['@tailwind-x/runtime']).toBe('workspace:^')
        }
    )

    test.each(examples)(
        '%s imports only the published packages, never a private package or a file of packages/',
        (name) => {
            const violations = sourcesOf(name).flatMap(({ file, text }) =>
                importsOf(text)
                    .filter(
                        (spec) =>
                            (spec.startsWith('@tailwind-x/') &&
                                !EXAMPLE_WORKSPACE_DEPENDENCIES.includes(
                                    spec.split('/').slice(0, 2).join('/')
                                )) ||
                            /(?:^|\/)packages\//u.test(spec) ||
                            /^@tailwind-x\/core\/.*\bsrc\b/u.test(spec)
                    )
                    .map((spec) => `${file}: ${spec}`)
            )
            expect(violations).toEqual([])
        }
    )

    test.each(examples)('%s aliases nothing into sources', (name) => {
        const violations = sourcesOf(name)
            .filter(({ file }) =>
                /(?:^|\/)vite\.config\.[cm]?[jt]s$/u.test(file)
            )
            .filter(({ text }) => /\balias\b|packages\/[\w-]+\/src/u.test(text))
            .map(({ file }) => file)
        expect(violations).toEqual([])
    })

    test.each(examples)(
        '%s has no file over 600 lines and no `channel`',
        (name) => {
            const violations = sourcesOf(name).flatMap(({ file, text }) => [
                ...(text.split('\n').length > 601
                    ? [`${file}: over 600 lines`]
                    : []),
                ...(/\bchannels?\b/iu.test(text) ? [`${file}: channel`] : []),
            ])
            expect(violations).toEqual([])
        }
    )

    test('the root build and dev leave the examples out', () => {
        // On a fresh install pnpm cannot link an example's `tx` before the facade is built, so the root build that CI
        // runs builds the packages only; the packed examples case builds the examples from the tarballs.
        const scripts = (
            JSON.parse(
                readFileSync(path.join(repository, 'package.json'), 'utf8')
            ) as { readonly scripts: Record<string, string> }
        ).scripts
        expect(scripts['build']).toBe(
            'turbo run build --filter=!@tx-examples/*'
        )
        expect(scripts['dev']).toContain('--filter=!@tx-examples/*')
    })

    test('the packed consumer matrix has the examples case', () => {
        const matrix = readFileSync(
            path.join(repository, 'scripts/verify-package.mjs'),
            'utf8'
        )
        expect(matrix).toContain("id: 'examples'")
        expect(matrix).toContain('examplesCase')
    })
})
