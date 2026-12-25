/**
 * Live tier: a one-shot build's types rendered ahead (architecture §8) belong to that build and the render after it. A failure
 * kept by one build's ahead render, which no render raised (its publish never got that far), is not raised by the next
 * build's render: each build starts with nothing kept.
 */
import assert from 'node:assert/strict'
import type { FactOptions, TailwindHost } from '@tailwind-x/model'
import { TxError } from '@tailwind-x/model'
import {
    ChildTailwindHost,
    defaultChildEntry,
    NodeHostSpawner,
} from '@tailwind-x/tailwind'
import { edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'
import { Session } from '../session.ts'

const INJECTED = 'injected failure of the types probes'

/** The real child host whose types probes (`facts` without options) fail while `failing.probes` is set. */
function probeFailingHost(root: string, failing: { probes: boolean }) {
    const host = new ChildTailwindHost({
        spawner: new NodeHostSpawner(defaultChildEntry(), root),
    })
    return new Proxy(host, {
        get(target, key) {
            const value: unknown = Reflect.get(target, key, target)
            if (key !== 'facts')
                return typeof value === 'function' ? value.bind(target) : value
            return (candidates: readonly string[], options?: FactOptions) => {
                if (failing.probes && options === undefined)
                    return Promise.reject(new TxError('TX1406', INJECTED))
                return target.facts(candidates, options)
            }
        },
    }) as TailwindHost
}

describe('types rendered ahead (architecture §8)', () => {
    test('a failure kept by one build is not raised by the next build’s render', async () => {
        const root = edgeProject('4.3.5', {
            'tx.config.ts': `export default {
    entries: { app: { css: './src/styles.css', include: ['./src/**/*.ts'], output: './dist/app.css' } },
}
`,
            'src/styles.css': '@import "tailwindcss";\n',
            'src/button.ts': `import { tx } from '@tailwind-x/core'

export const s = tx.create({ base: { padding: 'p-4', color: 'text-red-500' } })
`,
        })
        const failing = { probes: true }
        const session = await Session.start({
            root,
            store: 'bypass',
            css: 'written',
            host: probeFailingHost(root, failing),
        })
        try {
            // Build 1 keeps its ahead failure; its publish never renders (as when it stops before the types).
            const first = await session.build({ typesAhead: true })
            assert.deepEqual(first.diagnostics, [])
            failing.probes = false
            const second = await session.build({ typesAhead: true })
            assert.deepEqual(second.diagnostics, [])
            const types = await session.publish(second)
            assert.deepEqual(types.diagnostics, [])
            assert.ok(types.files.size > 0)
        } finally {
            await session.dispose()
        }
    }, 180_000)
})
