/**
 * Unit tier: how a loaded state's Level 2 reaches the user-code host (architecture §7). A Level 2 the session read from
 * the store makes the host derive its own once a fact is missing, and the host replies with its summary's identity
 * alone (`level2` with `summary: false`): the session holds the summary already. That identity must still be the
 * state's own (`sameState`), else TX0001. A Level 2 the host made is asked once, with its summary.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
    type CatalogueSummary,
    type LevelTwoIdentity,
    type HostResults,
    type StateRead,
    type ThemeSurface,
    TxError,
} from '@tailwind-x/model'
import { afterAll, describe, test } from 'vitest'
import { StageClock } from '../pipeline/stage_clock.ts'
import { StateKnowledge } from '../pipeline/state_knowledge.ts'
import type {
    KnowledgeStore,
    StoredLocation,
} from '../store/knowledge_store.ts'

const SURFACE = { prefix: null } as unknown as ThemeSurface
const STYLESHEET: StateRead = ['stylesheet', 'sha256:a1']
const PLUGIN: StateRead = ['module', 'sha256:b1']

function summaryOf(
    base: string,
    reads: readonly StateRead[]
): CatalogueSummary {
    return {
        digest: `${base}+${reads.join()}`,
        base,
        reads: [...reads],
    } as unknown as CatalogueSummary
}
const replyOf = (summary: CatalogueSummary) =>
    ({ summary, surface: SURFACE }) as unknown as HostResults['level2']

/** A host whose `level2` derives `summary`; it records each request. */
class FakeHost {
    readonly calls: string[] = []
    readonly summary: CatalogueSummary
    constructor(summary: CatalogueSummary) {
        this.summary = summary
    }
    async level1() {
        this.calls.push('level1')
        return reply({
            summary: null,
            surface: SURFACE,
            stored: { read: 'none', written: false },
        })
    }
    async level2(options?: { readonly summary: false }) {
        if (options?.summary === false) {
            this.calls.push('level2 identity')
            const { digest, base, reads } = this.summary
            const identity: LevelTwoIdentity = {
                digest,
                ...(base === undefined ? {} : { base }),
                ...(reads === undefined ? {} : { reads: [...reads] }),
            }
            return reply(identity)
        }
        this.calls.push('level2')
        return reply(replyOf(this.summary))
    }
}
const reply = <T>(result: T) => ({
    result,
    readSetDigest: 'sha256:r',
    computeMs: 1,
    totalMs: 1,
})

/** A store holding the Level 1 head and, when given, a Level 2 reply. */
function storeWith(levelTwo: CatalogueSummary | null): KnowledgeStore {
    return {
        writable: true,
        async read(type) {
            if (type.name === 'tx-level-one-head')
                return { surface: SURFACE } as never
            if (type.name === 'tx-level-two' && levelTwo !== null)
                return { reply: replyOf(levelTwo) } as never
            return undefined
        },
        async write() {},
        async locate(): Promise<StoredLocation> {
            return {
                file: 'none',
                digest: 'sha256:k',
                exists: false,
                staged: null,
            }
        },
        async adopt() {},
        async touch() {},
        async discard() {},
    }
}

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'tx-state-knowledge-'))
const packageDir = path.join(temporary, 'tailwindcss')
fs.mkdirSync(packageDir)
fs.writeFileSync(path.join(packageDir, 'package.json'), '{"version":"4.3.5"}')
afterAll(() => fs.rmSync(temporary, { recursive: true, force: true }))

async function opened(host: FakeHost, levelTwo: CatalogueSummary | null) {
    const clock = new StageClock()
    const knowledge = await StateKnowledge.open({
        root: temporary,
        host: host as never,
        store: storeWith(levelTwo),
        state: {
            version: '4.3.5',
            packageDir,
            prefix: null,
            stateReads: { entries: [], digest: 'sha256:s' },
        },
        css: path.join(temporary, 'styles.css'),
        tailwind: null,
        clock,
    })
    return { knowledge, clock }
}

describe('a loaded state’s Level 2 in the host', () => {
    test('a stored Level 2: the host derives its own and replies with the identity alone, which is the state’s', async () => {
        const stored = summaryOf('sha256:knowledge', [STYLESHEET])
        const host = new FakeHost(stored)
        const { knowledge, clock } = await opened(host, stored)
        const levelTwo = await knowledge.levelTwo(clock)
        assert.equal(levelTwo.reply.summary, stored)
        assert.deepEqual(host.calls, [])
        assert.equal(knowledge.hostKnows, false)
        await knowledge.ensureHost(clock)
        await knowledge.ensureHost(clock)
        assert.deepEqual(host.calls, ['level1', 'level2 identity'])
        assert.equal(knowledge.hostKnows, true)
    })

    test('a stored Level 2 whose reads the host holds more of is still the state’s own (sameState)', async () => {
        const stored = summaryOf('sha256:knowledge', [STYLESHEET])
        const host = new FakeHost(
            summaryOf('sha256:knowledge', [STYLESHEET, PLUGIN])
        )
        const { knowledge, clock } = await opened(host, stored)
        await knowledge.levelTwo(clock)
        await knowledge.ensureHost(clock)
        assert.deepEqual(host.calls, ['level1', 'level2 identity'])
    })

    test('a stored Level 2 of other knowledge than the host’s is TX0001, with both digests', async () => {
        const stored = summaryOf('sha256:stored', [STYLESHEET])
        const own = summaryOf('sha256:own', [STYLESHEET])
        const host = new FakeHost(own)
        const { knowledge, clock } = await opened(host, stored)
        await knowledge.levelTwo(clock)
        const error = await knowledge.ensureHost(clock).catch((e: unknown) => e)
        assert.ok(error instanceof TxError)
        assert.equal(error.code, 'TX0001')
        assert.equal(
            error.message,
            `TX0001: the stored Level 2 knowledge (${stored.digest}) is not the state's own (${own.digest})`
        )
    })

    test('a Level 2 the host made is asked once, with its summary', async () => {
        const own = summaryOf('sha256:own', [STYLESHEET])
        const host = new FakeHost(own)
        const { knowledge, clock } = await opened(host, null)
        const levelTwo = await knowledge.levelTwo(clock)
        assert.equal(levelTwo.reply.summary, own)
        await knowledge.ensureHost(clock)
        assert.deepEqual(host.calls, ['level1', 'level2'])
    })
})
