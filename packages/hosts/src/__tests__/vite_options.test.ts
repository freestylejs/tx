import path from 'node:path'
import { expect, test } from 'vitest'
import { liveSessionOptions } from '../vite/options.ts'

test('live Vite options preserve file config resolution and forward data without normalizing it', () => {
    const root = '/project'
    expect(liveSessionOptions(root, {}, path.posix)).toEqual({ root })
    expect(
        liveSessionOptions(root, { config: 'config/tx.ts' }, path.posix)
    ).toEqual({
        root,
        configFile: '/project/config/tx.ts',
    })
    expect(
        liveSessionOptions(
            'C:\\project',
            { config: 'config/tx.ts' },
            path.win32
        )
    ).toEqual({
        root: 'C:\\project',
        configFile: 'C:\\project\\config\\tx.ts',
    })
    const config = {
        entries: {
            app: {
                css: './bench.css',
                include: ['./bench.ts'],
            },
        },
        typegen: { output: '.bench-types' },
    }
    const options = liveSessionOptions(
        root,
        { config, cacheMode: 'bypass' },
        path.posix
    )
    expect(options).toEqual({ root, config, cacheMode: 'bypass' })
    expect(options.config).toBe(config)
    expect(
        liveSessionOptions(root, { cacheMode: 'read-only' }, path.posix)
    ).toEqual({ root, cacheMode: 'read-only' })
    expect(() =>
        Reflect.apply(liveSessionOptions, undefined, [
            root,
            { cacheMode: 'invalid' },
            path.posix,
        ])
    ).toThrow('TX0001')
})
