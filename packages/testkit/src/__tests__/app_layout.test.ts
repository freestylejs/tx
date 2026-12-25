// The repository's private apps (`app/*`, the playground): they consume only the published packages, as a user does,
// and stay out of the root build.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { APP_SCOPE, APP_WORKSPACE_DEPENDENCIES } from '../workspace.ts'
import { importsOf } from './support/package_sources.ts'

const repository = path.resolve(import.meta.dirname, '../../../..')
const appsDir = path.join(repository, 'app')

interface Manifest {
    readonly name: string
    readonly version: string
    readonly private?: boolean
    readonly type?: string
    readonly scripts?: Record<string, string>
    readonly dependencies?: Record<string, string>
    readonly devDependencies?: Record<string, string>
    readonly peerDependencies?: Record<string, string>
}

const apps = readdirSync(appsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)

const manifestOf = (name: string): Manifest =>
    JSON.parse(
        readFileSync(path.join(appsDir, name, 'package.json'), 'utf8')
    ) as Manifest

const GENERATED = new Set(['node_modules', 'dist', '.tx', 'tx-build', '.turbo'])
const SOURCE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs)$/u
/** The one place outside an app its server may import from: the repository's packed-consumer helpers. */
const ALLOWED_RELATIVE = /^scripts\/packed\/[\w.-]+\.mjs$/u

/** Whether a relative import reaches outside the app other than to the packed-consumer helpers. */
function leavesApp(app: string, file: string, spec: string): boolean {
    if (!spec.startsWith('.')) return false
    const target = path.resolve(repository, path.dirname(file), spec)
    const inside = path.relative(path.join(appsDir, app), target)
    if (!inside.startsWith('..')) return false
    return !ALLOWED_RELATIVE.test(
        path.relative(repository, target).split(path.sep).join('/')
    )
}

/** Every script source of an app, relative to the repository, without installed or generated files. */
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
    walk(path.join(appsDir, name))
    return found
}

const dependenciesOf = (manifest: Manifest): [string, string][] =>
    [
        manifest.dependencies,
        manifest.devDependencies,
        manifest.peerDependencies,
    ].flatMap((field) => Object.entries(field ?? {}))

describe('private apps', () => {
    test('the playground exists', () => {
        expect(apps).toEqual(['playground'])
    })

    test('the workspace lists app/*', () => {
        const workspace = readFileSync(
            path.join(repository, 'pnpm-workspace.yaml'),
            'utf8'
        )
        expect(workspace).toMatch(/^\s*-\s*app\/\*\s*$/mu)
    })

    test.each(apps)('%s is a private app at version 0.0.0', (name) => {
        const manifest = manifestOf(name)
        expect(manifest.name).toBe(`${APP_SCOPE}${name}`)
        expect(manifest.private).toBe(true)
        expect(manifest.version).toBe('0.0.0')
        expect(manifest.type).toBe('module')
    })

    test.each(apps)(
        "%s's UI depends only on @tailwind-x/core, @tailwind-x/runtime and external packages",
        (name) => {
            const violations = dependenciesOf(manifestOf(name)).flatMap(
                ([dep, spec]) => {
                    if (APP_WORKSPACE_DEPENDENCIES.includes(dep)) return []
                    if (dep.startsWith('@tailwind-x/'))
                        return [`${dep}: a private package`]
                    return spec.startsWith('workspace:') ||
                        spec.startsWith('link:')
                        ? [`${dep}: ${spec}`]
                        : []
                }
            )
            expect(violations).toEqual([])
        }
    )

    test.each(apps)(
        '%s names the published packages as workspace dependencies (what a user installs)',
        (name) => {
            const specs = Object.fromEntries(dependenciesOf(manifestOf(name)))
            expect(specs['@tailwind-x/core']).toBe('workspace:^')
            expect(specs['@tailwind-x/runtime']).toBe('workspace:^')
        }
    )

    test.each(apps)(
        '%s imports only the published packages and, by relative path, the packed-consumer helpers',
        (name) => {
            const violations = sourcesOf(name).flatMap(({ file, text }) =>
                importsOf(text)
                    .filter(
                        (spec) =>
                            (spec.startsWith('@tailwind-x/') &&
                                !APP_WORKSPACE_DEPENDENCIES.includes(
                                    spec.split('/').slice(0, 2).join('/')
                                )) ||
                            /(?:^|\/)packages\//u.test(spec) ||
                            /^@tailwind-x\/core\/.*\bsrc\b/u.test(spec) ||
                            leavesApp(name, file, spec)
                    )
                    .map((spec) => `${file}: ${spec}`)
            )
            expect(violations).toEqual([])
        }
    )

    test.each(apps)('%s aliases nothing into sources', (name) => {
        const violations = sourcesOf(name)
            .filter(({ file }) =>
                /(?:^|\/)vite\.config\.[cm]?[jt]s$/u.test(file)
            )
            .filter(({ text }) => /\balias\b|packages\/[\w-]+\/src/u.test(text))
            .map(({ file }) => file)
        expect(violations).toEqual([])
    })

    test.each(apps)(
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

    test.each(apps)(
        '%s has no build, dev or ts:typecheck script, so the root build, dev and typecheck leave it out',
        (name) => {
            const scripts = manifestOf(name).scripts ?? {}
            for (const task of ['build', 'dev', 'ts:typecheck'])
                expect(Object.keys(scripts)).not.toContain(task)
            expect(scripts['playground']).toBeTypeOf('string')
        }
    )

    test('the root names the playground and its acceptance', () => {
        const scripts = (
            JSON.parse(
                readFileSync(path.join(repository, 'package.json'), 'utf8')
            ) as { readonly scripts: Record<string, string> }
        ).scripts
        expect(scripts['playground']).toContain('@tx-app/playground')
        expect(scripts['test:playground']).toContain('@tx-app/playground')
        expect(
            existsSync(path.join(appsDir, 'playground/scripts/acceptance.ts'))
        ).toBe(true)
    })
})
