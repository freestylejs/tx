import assert from 'node:assert/strict'
import path from 'node:path'
import { describe, test } from 'vitest'
import {
    registerVitestCacheKey,
    type VitestCacheContext,
    type VitestCacheKeyCallback,
    type VitestCacheRevision,
    type VitestCacheSession,
    vitestCacheKey,
} from '../vite/vitest_cache.ts'

const makeRevision = (files: readonly string[]): VitestCacheRevision => ({
    entries: new Map([
        ['app', { texts: new Map(files.map((file) => [file, ''])) }],
    ]),
})

describe('Vitest cache key hook registration and pre-commit opt-out', () => {
    test('registers via defineCacheKeyGenerator or experimental_defineCacheKeyGenerator when present', () => {
        const calls: string[] = []
        const cb: VitestCacheKeyCallback = () => false

        const both: VitestCacheContext = {
            defineCacheKeyGenerator: () => calls.push('stable'),
            experimental_defineCacheKeyGenerator: () =>
                calls.push('experimental'),
        }
        registerVitestCacheKey(both, cb)
        assert.deepEqual(calls, ['stable'])

        calls.length = 0
        let captured: VitestCacheKeyCallback | null = null
        const experimentalOnly: VitestCacheContext = {
            experimental_defineCacheKeyGenerator: (fn) => {
                calls.push('experimental')
                captured = fn
            },
        }
        registerVitestCacheKey(experimentalOnly, cb)
        assert.deepEqual(calls, ['experimental'])
        assert.equal(captured, cb)

        // Older Vitest / plain Vite without either hook: no error, nothing registered.
        registerVitestCacheKey({}, cb)
    })

    test('opts project source files out before the first commit even when a session is open', () => {
        const projectFile = '/proj/src/panel.ts'
        const depFile = '/proj/node_modules/pkg/index.js'
        const cssFile = '/proj/src/app.css'
        const noCss = () => null

        // No session yet
        assert.equal(
            vitestCacheKey(projectFile, path.posix, null, noCss),
            false
        )
        assert.equal(
            vitestCacheKey(depFile, path.posix, null, noCss),
            undefined
        )

        // Session open, but neither current nor rejected has committed yet
        const uncommitted: VitestCacheSession = {
            current: null,
            rejected: null,
        }
        assert.equal(
            vitestCacheKey(projectFile, path.posix, uncommitted, noCss),
            false
        )
        assert.equal(
            vitestCacheKey(depFile, path.posix, uncommitted, noCss),
            undefined
        )

        // Once committed, only TX-compiled modules and entry CSS opt out
        const committed: VitestCacheSession = {
            current: makeRevision([projectFile]),
            rejected: null,
        }
        assert.equal(
            vitestCacheKey(projectFile, path.posix, committed, noCss),
            false
        )
        assert.equal(
            vitestCacheKey('/proj/src/plain.ts', path.posix, committed, noCss),
            undefined
        )
        assert.equal(
            vitestCacheKey(depFile, path.posix, committed, noCss),
            undefined
        )
        assert.equal(
            vitestCacheKey(cssFile, path.posix, committed, (file) =>
                file === cssFile ? 'app' : null
            ),
            false
        )
    })
})
