/**
 * The pure parts of the webpack, Next.js and PostCSS hosts (integrations guide): watch-plan messages, webpack's watch
 * report as file events, asset names, a residual's linked files, and the Turbopack refusal.
 */
import path from 'node:path'
import { TxError } from '@tailwind-x/model'
import type { TxFileId } from '@tailwind-x/session'
import { describe, expect, test } from 'vitest'
import { turbopackSelected, withTailwindX } from '../next/index.ts'
import { watchMessages } from '../postcss/index.ts'
import {
    assetNameOf,
    fileEventsOf,
    linkedFilesOf,
    TailwindXWebpackPlugin,
} from '../webpack/index.ts'

const id = (file: string) => file as TxFileId

describe('PostCSS watch messages', () => {
    test("each file is a dependency and each context's glob a dir-dependency on its directory, once", () => {
        expect(
            watchMessages({
                files: [
                    '/p/tx.config.ts',
                    '/p/src/app.css',
                    '/p/tx.config.ts',
                ].map(id),
                // The session plans a context at each include glob's static base, with the rest of the glob.
                contexts: [
                    {
                        directory: id('/p/src'),
                        root: id('/p/src'),
                        include: ['**/*.ts'],
                        exclude: [],
                    },
                    {
                        directory: id('/p/src'),
                        root: id('/p/src'),
                        include: ['**/*.tsx'],
                        exclude: ['skip/**'],
                    },
                    {
                        directory: id('/p/src'),
                        root: id('/p/src'),
                        include: ['**/*.ts'],
                        exclude: [],
                    },
                    {
                        directory: id('/p/one'),
                        root: id('/p/one'),
                        include: ['file.ts'],
                        exclude: [],
                    },
                ],
            })
        ).toEqual([
            {
                type: 'dependency',
                plugin: 'tailwind-x',
                file: '/p/tx.config.ts',
            },
            {
                type: 'dependency',
                plugin: 'tailwind-x',
                file: '/p/src/app.css',
            },
            {
                type: 'dir-dependency',
                plugin: 'tailwind-x',
                dir: '/p/src',
                glob: '**/*.ts',
            },
            {
                type: 'dir-dependency',
                plugin: 'tailwind-x',
                dir: '/p/src',
                glob: '**/*.tsx',
            },
            {
                type: 'dir-dependency',
                plugin: 'tailwind-x',
                dir: '/p/one',
                glob: 'file.ts',
            },
        ])
    })
})

describe('webpack watch report as file events', () => {
    const probe = {
        isFile: (file: string) => !file.endsWith('/src'),
        known: (file: string) => file !== '/p/src/new.ts',
    }

    test('removed is unlink, a read file change, a new file add, a directory nothing', () => {
        expect(
            fileEventsOf(
                ['/p/src/a.ts', '/p/src/new.ts', '/p/src', '/p/src/gone.ts'],
                ['/p/src/gone.ts'],
                probe
            )
        ).toEqual([
            { file: '/p/src/gone.ts', kind: 'unlink' },
            { file: '/p/src/a.ts', kind: 'change' },
            { file: '/p/src/new.ts', kind: 'add' },
        ])
    })

    test('a missing path the revision never read is no event', () => {
        expect(fileEventsOf([], ['/p/src/new.ts'], probe)).toEqual([])
    })

    test('the first compilation reports nothing', () => {
        expect(fileEventsOf(undefined, undefined, probe)).toEqual([])
    })
})

describe('webpack asset names', () => {
    test('the configured output from the project root, with / separators', () => {
        const root = path.resolve('/p')
        expect(assetNameOf(root, path.join(root, 'dist', 'app.css'))).toBe(
            'dist/app.css'
        )
        expect(assetNameOf(root, path.join(root, 'app.css'))).toBe('app.css')
    })
})

describe("a residual's linked files", () => {
    test('every project module reached through imports, itself and outside imports excluded', () => {
        const links = new Map([
            [
                '/p/reader.ts',
                new Map<string, string | null>([
                    ['./producer', '/p/producer.ts'],
                    ['react', null],
                ]),
            ],
            [
                '/p/producer.ts',
                new Map<string, string | null>([
                    ['./tokens', '/p/tokens.ts'],
                    ['./reader', '/p/reader.ts'],
                ]),
            ],
            ['/p/tokens.ts', new Map<string, string | null>()],
        ])
        expect(linkedFilesOf('/p/reader.ts', links).toSorted()).toEqual([
            '/p/producer.ts',
            '/p/tokens.ts',
        ])
        expect(linkedFilesOf('/p/tokens.ts', links)).toEqual([])
    })
})

describe('Next.js', () => {
    test('Turbopack is selected by a set TURBOPACK', () => {
        expect(turbopackSelected({})).toBe(false)
        expect(turbopackSelected({ TURBOPACK: '' })).toBe(false)
        expect(turbopackSelected({ TURBOPACK: '0' })).toBe(false)
        expect(turbopackSelected({ TURBOPACK: 'false' })).toBe(false)
        expect(turbopackSelected({ TURBOPACK: '1' })).toBe(true)
        expect(turbopackSelected({ TURBOPACK: 'auto' })).toBe(true)
    })

    test('withTailwindX throws TX1811 under Turbopack before returning a config', () => {
        const prior = process.env.TURBOPACK
        process.env.TURBOPACK = '1'
        try {
            let thrown: unknown = null
            try {
                withTailwindX({}, { config: 'tx.config.ts' })
            } catch (error) {
                thrown = error
            }
            expect(thrown).toBeInstanceOf(TxError)
            const diagnostic = (thrown as TxError).diagnostic
            expect(diagnostic.code).toBe('TX1811')
            expect(diagnostic.message).toMatch(/Turbopack/u)
            expect(diagnostic.suggestedResolution).toMatch(/--webpack/u)
        } finally {
            if (prior === undefined) delete process.env.TURBOPACK
            else process.env.TURBOPACK = prior
        }
    })

    test("withTailwindX composes the app's webpack function and adds one plugin per compiler", async () => {
        const seen: string[] = []
        const config = withTailwindX(
            {
                reactStrictMode: true,
                webpack: (
                    webpack: object,
                    context: { nextRuntime?: string }
                ) => {
                    seen.push(context.nextRuntime ?? 'client')
                    return Promise.resolve({ ...webpack, marked: true })
                },
            },
            { config: './tx.config.ts' }
        )
        expect(config.reactStrictMode).toBe(true)
        // Next calls the hook once per compiler, with its webpack config and context.
        const hook = config.webpack as unknown as (
            webpack: object,
            context: object
        ) => Promise<{ marked?: boolean; plugins: unknown[] }>
        const client = await hook(
            { plugins: [] },
            { dir: '/p', isServer: false }
        )
        const server = await hook(
            {},
            { dir: '/p', isServer: true, nextRuntime: 'nodejs' }
        )
        expect(seen).toEqual(['client', 'nodejs'])
        expect(client.marked).toBe(true)
        expect(client.plugins).toHaveLength(1)
        expect(client.plugins[0]).toBeInstanceOf(TailwindXWebpackPlugin)
        expect(server.plugins[0]).toBeInstanceOf(TailwindXWebpackPlugin)
    })
})
