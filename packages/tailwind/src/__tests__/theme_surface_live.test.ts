// Live tier: the theme surface the real child records on the oldest and newest edges. Variants resolve in
// `--breakpoint` and `--container` only, so those are build-static; the `animate` root makes `--animate` a resource;
// a project's own `@theme` namespace read by an `@utility` is runtime; `@theme default` keys are Tailwind's own.
import { afterAll, describe, expect, test } from 'vitest'
import type { ThemeSurface } from '@tailwind-x/model'
import type { ChildTailwindHost } from '../host/child_host.ts'
import { FixtureProject, hostFor } from './fixture_project.ts'

const exposureOf = (surface: ThemeSurface, namespace: string) =>
    surface.namespaces.find((entry) => entry.namespace === namespace)

describe.each(['4.0.0', '4.3.5'] as const)(
    'theme surface on %s',
    { timeout: 120_000 },
    (edge) => {
        const opened: { host: ChildTailwindHost; project: FixtureProject }[] =
            []

        afterAll(async () => {
            for (const { host, project } of opened) {
                await host.dispose()
                project.dispose()
            }
        })

        const open = (css: string) => {
            const project = FixtureProject.create(edge, { 'entry.css': css })
            const host = hostFor(project)
            opened.push({ host, project })
            return { host, project }
        }

        test('Level 1: variants resolve in the breakpoint and container namespaces; defaults are Tailwind’s theme', async () => {
            const { host, project } = open('@import "tailwindcss";\n')
            await host.loadState(project.root, project.entry())
            const { result } = await host.level1(project.root)
            const surface = result.surface
            expect(exposureOf(surface, '--breakpoint')?.exposure).toBe(
                'build-static'
            )
            expect(exposureOf(surface, '--container')).toMatchObject({
                exposure: 'build-static',
                keys: expect.arrayContaining(['maxWidth']),
            })
            expect(exposureOf(surface, '--animate')).toEqual({
                namespace: '--animate',
                exposure: 'resource',
                keys: ['animation'],
            })
            expect(exposureOf(surface, '--color')).toMatchObject({
                exposure: 'runtime',
                keys: expect.arrayContaining(['backgroundColor', 'color']),
            })
            expect(
                surface.namespaces
                    .filter((entry) => entry.exposure === 'build-static')
                    .map((entry) => entry.namespace)
            ).toEqual(['--breakpoint', '--container'])
            expect(surface.defaults).toContain('--color-red-500')
            expect(surface.defaults).toContain('--breakpoint-md')
            expect(surface.prefix).toBeNull()
        })

        test("Level 2: a project's own namespace is runtime, read by its utility's key", async () => {
            const { host, project } = open(
                [
                    '@import "tailwindcss" prefix(tw);',
                    '@theme { --tab-size-wide: 8; }',
                    '@utility tab-* { tab-size: --value(--tab-size-*); }',
                    '',
                ].join('\n')
            )
            await host.loadState(project.root, project.entry())
            await host.level1(project.root, { prefix: 'tw' })
            const { result } = await host.level2()
            expect(exposureOf(result.surface, '--tab-size')).toEqual({
                namespace: '--tab-size',
                exposure: 'runtime',
                keys: ['tabSize'],
            })
            expect(result.surface.prefix).toBe('tw')
            // A functional breakpoint resolves in its namespace on each compile, on every edge; a static one like `md`
            // bakes its value at registration (4.3.5 reads nothing when it compiles).
            expect(
                result.summary.variants.find(
                    (variant) => variant.name === 'max'
                )?.themeNamespaces
            ).toEqual(['--breakpoint'])
        })
    }
)
