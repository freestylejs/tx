// Architecture test (architecture_final.md §3.1): every package on disk is one the architecture names, depends only
// downward, resolves its source first, and is publishable exactly when the architecture says so.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { WORKSPACE_PACKAGES, workspacePackage } from '../workspace.ts'

const packagesDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../..'
)

interface Manifest {
    readonly name: string
    readonly version: string
    readonly private?: boolean
    readonly publishConfig?: { readonly access?: string }
    readonly exports: Record<string, unknown>
    readonly dependencies?: Record<string, string>
    readonly devDependencies?: Record<string, string>
}

const manifests: readonly (readonly [string, Manifest])[] = readdirSync(
    packagesDir,
    { withFileTypes: true }
)
    .filter(
        (entry) =>
            entry.isDirectory() &&
            existsSync(path.join(packagesDir, entry.name, 'package.json'))
    )
    .map((entry) => {
        const manifest = JSON.parse(
            readFileSync(
                path.join(packagesDir, entry.name, 'package.json'),
                'utf8'
            )
        ) as Manifest
        return [entry.name, manifest] as const
    })

const isWorkspace = (dep: string): boolean => dep.startsWith('@tailwind-x/')

const TESTKIT = '@tailwind-x/testkit'

/** Workspace packages a package uses: installed, or bundled into a published one (the test kit is for tests only). */
const workspaceDependencies = (manifest: Manifest): string[] =>
    [
        ...new Set([
            ...Object.keys(manifest.dependencies ?? {}),
            ...Object.keys(manifest.devDependencies ?? {}).filter(
                (dep) => dep !== TESTKIT
            ),
        ]),
    ].filter(isWorkspace)

describe('workspace layout', () => {
    test('the architecture names each package once', () => {
        const names = WORKSPACE_PACKAGES.map((entry) => entry.name)
        expect(new Set(names).size).toBe(names.length)
    })

    test.each(manifests)(
        '%s is a package of the architecture, in its directory',
        (dir, manifest) => {
            expect(workspacePackage(manifest.name)?.dir).toBe(dir)
        }
    )

    test.each(manifests)(
        '%s depends only on what the architecture allows',
        (_, manifest) => {
            const allowed = workspacePackage(manifest.name)?.dependsOn ?? []
            for (const dep of workspaceDependencies(manifest))
                expect(allowed).toContain(dep)
        }
    )

    test.each(manifests)('%s resolves its source first', (_, manifest) => {
        const entries = Object.entries(manifest.exports).filter(
            ([key, value]) =>
                !key.endsWith('.json') &&
                !key.includes('*') &&
                typeof value === 'object' &&
                value !== null
        ) as [string, Record<string, string>][]
        expect(entries.length).toBeGreaterThan(0)
        for (const [key, entry] of entries) {
            expect(Object.keys(entry)[0]).toBe('@tailwind-x/source')
            expect(entry['@tailwind-x/source']).toMatch(
                key === '.' ? /^\.\/src\/index\.ts$/u : /^\.\/src\/.+\.ts$/u
            )
        }
    })

    test.each(manifests)(
        '%s is publishable exactly when the architecture publishes it',
        (_, manifest) => {
            const published =
                workspacePackage(manifest.name)?.published === true
            expect(manifest.publishConfig?.access === 'public').toBe(published)
            // `changeset publish` skips a private package: a published one is public, at a release version; an
            // internal one stays private at 0.0.0.
            expect(manifest.private === true).toBe(!published)
            expect(manifest.version).toMatch(
                published ? /^[1-9]\d*\.\d+\.\d+$/u : /^0\.0\.0$/u
            )
        }
    )

    test.each(manifests)(
        '%s installs only published workspace packages when it is published',
        (_, manifest) => {
            if (!workspacePackage(manifest.name)?.published) return
            for (const dep of Object.keys(manifest.dependencies ?? {}).filter(
                isWorkspace
            ))
                expect(workspacePackage(dep)?.published).toBe(true)
        }
    )

    test.each(manifests)(
        '%s does not depend on the test kit at run time (tests may)',
        (_, manifest) => {
            expect(Object.keys(manifest.dependencies ?? {})).not.toContain(
                '@tailwind-x/testkit'
            )
        }
    )
})
