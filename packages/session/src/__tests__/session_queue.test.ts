import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { SupersededWork } from '../pipeline/superseded.ts'
import { SessionQueue } from '../session_queue.ts'

function barrier() {
    let release!: () => void
    const ready = new Promise<void>((resolve) => {
        release = resolve
    })
    return { ready, release: () => release() }
}

describe('after-commit queue work', () => {
    test('a rejected apply does not discard the pending work', async () => {
        const queue = new SessionQueue()
        const events: string[] = []
        const done = queue.after(async () => {
            events.push('render')
        })
        const apply = queue.apply(async () => {
            events.push('apply')
            throw new Error('rejected save')
        })
        await assert.rejects(apply, /rejected save/u)
        await done
        assert.deepEqual(events, ['apply', 'render'])
    })

    test('pending requests coalesce into the latest work', async () => {
        const queue = new SessionQueue()
        const rendered: string[] = []
        const first = queue.after(async () => {
            rendered.push('first')
        })
        const last = queue.after(async () => {
            rendered.push('last')
        })
        assert.equal(first, last)
        await last
        assert.deepEqual(rendered, ['last'])
    })

    test('a superseded in-flight attempt yields without deadlocking or publishing', async () => {
        const queue = new SessionQueue()
        const entered = barrier()
        const held = barrier()
        let attempts = 0
        let revision = 1
        const written: number[] = []
        const done = queue.after(async () => {
            attempts += 1
            if (attempts === 1) {
                entered.release()
                await held.ready
            }
            if (queue.superseded()) throw new SupersededWork()
            written.push(revision)
        })
        await entered.ready
        const apply = queue.apply(async () => {
            revision = 2
        })
        held.release()
        await Promise.all([done, apply])
        assert.equal(attempts, 2)
        assert.deepEqual(written, [2])
    })

    test('settled follows work deferred behind the captured tail', async () => {
        const queue = new SessionQueue()
        const entered = barrier()
        const held = barrier()
        const done = queue.after(async () => {
            entered.release()
            await held.ready
        })
        const apply = queue.apply(async () => {})
        let settled = false
        const quiet = queue.settled().then(() => {
            settled = true
        })
        await entered.ready
        await new Promise((resolve) => setImmediate(resolve))
        assert.equal(settled, false)
        held.release()
        await Promise.all([quiet, done, apply])
        assert.equal(settled, true)
    })

    test('a terminal failure is reported and does not poison later work', async () => {
        const queue = new SessionQueue()
        const error = new Error('types could not be written')
        await assert.rejects(
            queue.after(async () => {
                throw error
            }),
            (failure) => failure === error
        )
        let writes = 0
        await queue.after(async () => {
            writes += 1
        })
        assert.equal(writes, 1)
        assert.equal(await queue.run(async () => 42), 42)
    })
})
