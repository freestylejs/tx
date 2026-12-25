/**
 * The session's environment query asks the host for every row of `model`'s support table and states each
 * row's status from the version the host found; Tailwind and Oxide pass through as the host answered them.
 */
import { SUPPORTED_HOSTS, type TailwindHost } from '@tailwind-x/model'
import { expect, test } from 'vitest'
import { EnvironmentQuery } from '../queries/project_environment.ts'

test('every supported host is asked and reported in the table order with its status', async () => {
    const asked: { root: string; packages: readonly string[] }[] = []
    const host = {
        environment: (root: string, packages: readonly string[]) => {
            asked.push({ root, packages })
            return Promise.resolve({
                result: {
                    tailwind: {
                        status: 'found' as const,
                        version: '4.3.3',
                        path: '/p/node_modules/tailwindcss',
                    },
                    oxide: {
                        status: 'failed' as const,
                        failure: {
                            reason: 'oxide-unavailable' as const,
                            message: 'cannot be resolved',
                        },
                    },
                    packages: {
                        vite: {
                            version: '8.2.1',
                            path: '/p/node_modules/vite',
                        },
                        next: {
                            version: '15.5.0',
                            path: '/p/node_modules/next',
                        },
                        eslint: null,
                        webpack: null,
                    },
                },
                readSetDigest: 'sha256:0',
                computeMs: 1,
                totalMs: 1,
            })
        },
    } as unknown as TailwindHost
    const report = await new EnvironmentQuery('/p', host).environment()
    expect(asked).toEqual([
        { root: '/p', packages: SUPPORTED_HOSTS.map((row) => row.name) },
    ])
    expect(report.tailwind).toMatchObject({ status: 'found', version: '4.3.3' })
    expect(report.oxide).toMatchObject({
        status: 'failed',
        failure: { reason: 'oxide-unavailable' },
    })
    expect(
        report.hosts.map(({ name, range, status }) => [name, range, status])
    ).toEqual([
        ['vite', '>=8.0.0 <9.0.0', 'supported'],
        ['eslint', '>=9.0.0', 'not installed'],
        ['webpack', '>=5.0.0 <6.0.0', 'not installed'],
        ['next', '>=16.0.0 <17.0.0', 'unsupported'],
    ])
})
