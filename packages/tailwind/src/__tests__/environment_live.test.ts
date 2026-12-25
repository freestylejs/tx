// Live tier: the host's `environment` answer, what `tx doctor` reports. Tailwind and Oxide are loaded as
// a build loads them, with the same failures (TX1402, TX1404, TX1405 by reason), and each asked package resolves from
// the root by its own `package.json`, also when its `exports` hide it.
import { realpathSync } from 'node:fs'
import { afterAll, describe, expect, test } from 'vitest'
import { edgePackageDir, edgeTailwindDir } from './edges.ts'
import { FixtureProject, hostFor } from './fixture_project.ts'

const cleanup: (() => unknown)[] = []
afterAll(async () => {
    for (const step of cleanup.splice(0)) await step()
})

function open(
    edge: '4.0.0' | '4.3.5' | null,
    files: Record<string, string>,
    packages: readonly string[] = []
) {
    const project = FixtureProject.create(edge, files)
    if (edge !== null)
        for (const name of packages) project.linkPackage(edge, name)
    const host = hostFor(project)
    cleanup.push(
        () => host.dispose(),
        () => project.dispose()
    )
    return { project, host }
}

const manifest = (fields: Record<string, unknown>) => JSON.stringify(fields)

describe.each(['4.0.0', '4.3.5'] as const)(
    'environment on %s',
    { timeout: 120_000 },
    (edge) => {
        test('Tailwind and Oxide are found where a build loads them, with their versions', async () => {
            const { host, project } = open(edge, {}, ['@tailwindcss/oxide'])
            const { result } = await host.environment(project.root, [])
            expect(result.tailwind).toEqual({
                status: 'found',
                version: edge,
                path: edgeTailwindDir(edge),
            })
            expect(result.oxide).toEqual({
                status: 'found',
                version: edge,
                path: edgePackageDir(edge, '@tailwindcss/oxide'),
            })
            expect(result.packages).toEqual({})
        })

        test('a missing Oxide is the failure a scan reports (oxide-unavailable)', async () => {
            const { host, project } = open(edge, {})
            const { result } = await host.environment(project.root, [])
            expect(result.tailwind.status).toBe('found')
            expect(result.oxide).toMatchObject({
                status: 'failed',
                failure: { reason: 'oxide-unavailable' },
            })
        })
    }
)

describe(
    'environment of a project without a usable Tailwind',
    { timeout: 60_000 },
    () => {
        test('Tailwind missing from the root is tailwind-missing (TX1402)', async () => {
            const { host, project } = open(null, {})
            const { result } = await host.environment(project.root, [])
            expect(result.tailwind).toMatchObject({
                status: 'failed',
                failure: { reason: 'tailwind-missing' },
            })
        })

        test('a 3.x Tailwind is tailwind-unsupported (TX1404)', async () => {
            const { host, project } = open(null, {
                'node_modules/tailwindcss/package.json': manifest({
                    name: 'tailwindcss',
                    version: '3.4.17',
                    main: 'index.js',
                }),
                'node_modules/tailwindcss/index.js': 'module.exports = {}\n',
            })
            const { result } = await host.environment(project.root, [])
            expect(result.tailwind).toMatchObject({
                status: 'failed',
                failure: {
                    reason: 'tailwind-unsupported',
                    message: expect.stringContaining('3.4.17') as string,
                },
            })
        })
    }
)

describe('environment of host packages', { timeout: 60_000 }, () => {
    test('each package resolves by its package.json, by its main module when exports hide it, or is null', async () => {
        const { host, project } = open('4.3.5', {
            'node_modules/vite/package.json': manifest({
                name: 'vite',
                version: '8.2.1',
                type: 'module',
                exports: {
                    '.': './index.js',
                    './package.json': './package.json',
                },
            }),
            'node_modules/vite/index.js': 'export {}\n',
            'node_modules/next/package.json': manifest({
                name: 'next',
                version: '15.5.0',
                exports: { '.': './dist/index.js' },
            }),
            'node_modules/next/dist/index.js': 'module.exports = {}\n',
        })
        const { result } = await host.environment(project.root, [
            'vite',
            'next',
            'webpack',
        ])
        expect(result.packages).toEqual({
            vite: {
                version: '8.2.1',
                path: realpathSync(project.path('node_modules/vite')),
            },
            next: {
                version: '15.5.0',
                path: realpathSync(project.path('node_modules/next')),
            },
            webpack: null,
        })
    })
})
