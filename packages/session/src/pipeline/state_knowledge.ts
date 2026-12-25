import fs from 'node:fs/promises'
import path from 'node:path'
import {
    hashObject,
    type HostReply,
    type HostResults,
    LevelOneHead,
    LevelOneRecord,
    LevelTwoFacts,
    type LevelTwoIdentity,
    LevelTwoRecord,
    type ReadSet,
    sameState,
    type TailwindHost,
    type ThemeSurface,
    TxError,
} from '@tailwind-x/model'
import type { FactTable } from '../knowledge/fact_table.ts'
import type { KnowledgeStore } from '../store/knowledge_store.ts'
import { packageFiles } from '../store/package_files.ts'
import { isNotLoaded } from './host_errors.ts'
import type { StageClock } from './stage_clock.ts'

/** A loaded state as its knowledge is keyed: the host's `loadState` reply. */
export interface LoadedIdentity {
    readonly version: string
    readonly packageDir: string
    readonly prefix: string | null
    /** The state's own reads, whatever the host read before it. */
    readonly stateReads: ReadSet
}

type LevelTwoReply = HostResults['level2']

/** Level 2 of the state, and the facts stored with it (`undefined` when none are). */
export interface StateLevelTwo {
    readonly reply: LevelTwoReply
    readonly facts: LevelTwoFacts | undefined
}

/**
 * The knowledge of one loaded state through the knowledge store (architecture §7). A stored build reads Level 1's head
 * (its theme surface), Level 2's reply and the facts its builds asked for, and the user-code host derives nothing: it
 * builds Level 1 and Level 2 of the state only when a fact is missing (`ensureHost`), or when a dev session warms it
 * between edits. Every record is a pure function of its key: Level 1's is the Tailwind package's whole content and the
 * prefix; Level 2's adds the entry stylesheet, every read of the load outside the Tailwind package, and the
 * projection's Tailwind half.
 */
export class StateKnowledge {
    /** Level 1's theme surface: what the theme pass reads before the state holds the projection. */
    readonly surface: ThemeSurface
    readonly #root: string
    readonly #host: TailwindHost
    readonly #store: KnowledgeStore
    readonly #state: LoadedIdentity
    readonly #levelOneKey: LevelOneKey
    readonly #levelTwoKey: LevelTwoKey
    /** Whether the host holds Level 1 of this state's package (asked in this load). */
    #hostLevelOne: boolean
    /** The host's Level 2 of this state, once asked: facts are answered under it. What `sameState` reads of its summary. */
    #hostLevelTwo: Promise<LevelTwoIdentity> | null = null
    /** The host's whole reply, when it was asked for one: this state's Level 2 came from the host, not the store. */
    #hostReply: Promise<LevelTwoReply> | null = null
    #levelTwo: { reply: LevelTwoReply; written: boolean } | null = null

    private constructor(input: {
        root: string
        host: TailwindHost
        store: KnowledgeStore
        state: LoadedIdentity
        levelOneKey: LevelOneKey
        levelTwoKey: LevelTwoKey
        surface: ThemeSurface
        hostLevelOne: boolean
    }) {
        this.#root = input.root
        this.#host = input.host
        this.#store = input.store
        this.#state = input.state
        this.#levelOneKey = input.levelOneKey
        this.#levelTwoKey = input.levelTwoKey
        this.surface = input.surface
        this.#hostLevelOne = input.hostLevelOne
    }

    /**
     * Level 1 of a loaded state: its head from the store, else the host's Level 1 (from the Level 1 record or derived),
     * whose surface becomes the head. `css` is the entry stylesheet; `tailwind` the projection half the state holds.
     */
    static async open(input: {
        readonly root: string
        readonly host: TailwindHost
        readonly store: KnowledgeStore
        readonly state: LoadedIdentity
        readonly css: string
        readonly tailwind: string | null
        readonly clock: StageClock
    }): Promise<StateKnowledge> {
        const { root, host, store, state, clock } = input
        const levelOneKey: LevelOneKey = {
            tailwind: state.version,
            prefix: state.prefix,
            files: await packageFiles(state.packageDir),
        }
        const levelTwoKey: LevelTwoKey = {
            levelOne: hashObject(levelOneKey),
            entry: path.relative(root, input.css).split(path.sep).join('/'),
            reads: userReads(state.stateReads),
            tailwind: input.tailwind,
        }
        const head = await store.read(LevelOneHead, levelOneKey)
        const opened = (surface: ThemeSurface, hostLevelOne: boolean) =>
            new StateKnowledge({
                root,
                host,
                store,
                state,
                levelOneKey,
                levelTwoKey,
                surface,
                hostLevelOne,
            })
        if (head !== undefined) {
            // The Level 1 record stays in use while its head is: least recently used goes first.
            await store.touch(LevelOneRecord, levelOneKey)
            clock.note('level 1', 'head')
            return opened(head.surface, false)
        }
        const knowledge = opened(
            (await levelOneOfHost(input, levelOneKey, clock)).surface,
            true
        )
        await store.write(LevelOneHead, levelOneKey, {
            surface: knowledge.surface,
        })
        return knowledge
    }

    /** Level 2 of the state: the stored reply and facts, else the host's. */
    async levelTwo(clock: StageClock): Promise<StateLevelTwo> {
        const stored = await this.#store.read(LevelTwoRecord, this.#levelTwoKey)
        if (stored !== undefined) {
            this.#levelTwo = { reply: stored.reply, written: true }
            clock.note('level 2', 'stored')
            return {
                reply: stored.reply,
                facts: await this.#store.read(LevelTwoFacts, this.#levelTwoKey),
            }
        }
        const reply = await this.#askReply(clock)
        this.#levelTwo = { reply, written: false }
        clock.note('level 2', 'host')
        return { reply, facts: undefined }
    }

    /**
     * Makes the host hold this state's knowledge, so it answers facts under it: Level 1 and Level 2, asked once. Level 2
     * from the store must be the host's own state (`sameState`: its reads may differ by what a process carried), or the
     * store's key misses an input (TX0001). The session holds the summary then, so the host replies with its identity
     * alone (`level2` with `summary: false`).
     */
    async ensureHost(clock: StageClock): Promise<void> {
        const expected = this.#levelTwo?.reply.summary
        const held =
            expected === undefined
                ? (await this.#askReply(clock)).summary
                : await this.#askIdentity(clock)
        if (expected !== undefined && !sameState(expected, held))
            throw new TxError(
                'TX0001',
                `the stored Level 2 knowledge (${expected.digest}) is not the state's own (${held.digest})`,
                {
                    suggestedResolution:
                        'Report this as a tailwind-x defect; build with --no-cache meanwhile.',
                }
            )
    }

    /**
     * Asks the host to ready its standby with Level 1 from the stored record (a dev session, between edits), so a respawn
     * starts with Level 1 in memory. Nothing without a stored record.
     */
    async standby(): Promise<void> {
        if (this.#host.standby === undefined) return
        const location = await this.#store.locate(
            LevelOneRecord,
            this.#levelOneKey
        )
        if (!location.exists) return
        this.#host.standby(this.#root, {
            prefix: this.#state.prefix,
            stored: { key: location.digest, read: location.file, write: null },
        })
    }

    /** Whether the host holds this state's knowledge. */
    get hostKnows(): boolean {
        return this.#hostLevelTwo !== null
    }

    /**
     * Stores what this load learned: the Level 2 reply when the host made it, and the facts `table` learned since it was
     * seeded. Nothing is written when the host has read a file outside the Tailwind package since the load (a plugin
     * reading lazily): the key would not hold it; nor when its child respawned since (it holds no state to read).
     * Returns whether anything was written.
     */
    async persist(table: FactTable): Promise<boolean> {
        const levelTwo = this.#levelTwo
        if (levelTwo === null || !this.pending(table)) return false
        const facts = this.#learned(table)
        const now = await this.#host.stateReads().catch((error: unknown) => {
            if (isNotLoaded(error)) return null
            throw error
        })
        if (now === null) return false
        if (userReads(now.result) !== this.#levelTwoKey.reads) return false
        if (!levelTwo.written) {
            await this.#store.write(LevelTwoRecord, this.#levelTwoKey, {
                reply: levelTwo.reply,
            })
            levelTwo.written = true
        }
        if (facts !== null) {
            await this.#store.write(LevelTwoFacts, this.#levelTwoKey, facts)
            table.stored()
        }
        return true
    }

    /** Whether `persist` has something to write: a Level 2 reply the host made, or facts `table` learned under it. */
    pending(table: FactTable): boolean {
        const levelTwo = this.#levelTwo
        if (levelTwo === null || !this.#store.writable) return false
        return !levelTwo.written || this.#learned(table) !== null
    }

    #learned(table: FactTable): LevelTwoFacts | null {
        const learned = table.learned()
        return learned !== null &&
            learned.digest === this.#levelTwo?.reply.summary.digest
            ? learned
            : null
    }

    /** The host's Level 2 of this state with its summary, asked once; its identity is then the summary's. */
    #askReply(clock: StageClock): Promise<LevelTwoReply> {
        if (this.#hostReply === null) {
            const reply = this.#askHost(clock, () => this.#host.level2())
            const identity = reply.then((result) => result.summary)
            identity.catch(() => {})
            this.#hostReply = reply
            this.#hostLevelTwo = identity
            reply.catch(() => {
                if (this.#hostReply !== reply) return
                this.#hostReply = null
                this.#hostLevelTwo = null
            })
        }
        return this.#hostReply
    }

    /** The identity of the host's Level 2 of this state, asked once: from its whole reply when the host gave one. */
    #askIdentity(clock: StageClock): Promise<LevelTwoIdentity> {
        if (this.#hostLevelTwo === null) {
            const identity = this.#askHost(clock, () =>
                this.#host.level2({ summary: false })
            )
            this.#hostLevelTwo = identity
            identity.catch(() => {
                if (this.#hostLevelTwo === identity) this.#hostLevelTwo = null
            })
        }
        return this.#hostLevelTwo
    }

    /** Level 1 in the host when this load has not asked for it, then `level2`. */
    async #askHost<T>(
        clock: StageClock,
        levelTwo: () => Promise<HostReply<T>>
    ): Promise<T> {
        if (!this.#hostLevelOne) {
            await levelOneOfHost(
                {
                    root: this.#root,
                    host: this.#host,
                    store: this.#store,
                    state: this.#state,
                },
                this.#levelOneKey,
                clock
            )
            this.#hostLevelOne = true
        }
        const reply = await levelTwo()
        clock.note('level 2 ms', round(reply.computeMs))
        clock.note('level 2 total ms', round(reply.totalMs))
        return reply.result
    }
}

/** Level 1's key: the Tailwind package's whole content, so one changed byte of it misses (I3). */
interface LevelOneKey {
    readonly tailwind: string
    readonly prefix: string | null
    readonly files: readonly (readonly [string, string])[]
}

interface LevelTwoKey {
    readonly levelOne: string
    /** The entry stylesheet, relative to the project root. */
    readonly entry: string
    /** The digest of the load's reads outside the Tailwind package (the package is Level 1's key). */
    readonly reads: string
    /** The projection's Tailwind half the state holds, `null` for none. */
    readonly tailwind: string | null
}

const userReads = (readSet: ReadSet): string =>
    hashObject(readSet.entries.filter((entry) => entry.scope === 'user'))

/**
 * Level 1 in the host through the knowledge store (architecture §7): the host reads the record by path on a hit, or derives
 * Level 1 and writes the record to a staged path the store adopts. A record the host finds corrupt is deleted; the host
 * has derived Level 1 instead.
 */
async function levelOneOfHost(
    input: {
        readonly root: string
        readonly host: TailwindHost
        readonly store: KnowledgeStore
        readonly state: LoadedIdentity
    },
    key: LevelOneKey,
    clock: StageClock
): Promise<HostResults['level1']> {
    const { host, store } = input
    const location = await store.locate(LevelOneRecord, key)
    const staged = location.staged
    let reply: Awaited<ReturnType<TailwindHost['level1']>>
    try {
        reply = await host.level1(input.root, {
            prefix: input.state.prefix,
            stored: {
                key: location.digest,
                read: location.exists ? location.file : null,
                write: staged,
            },
        })
    } catch (error) {
        if (staged !== null) await fs.rm(staged, { force: true })
        throw error
    }
    const { read, written } = reply.result.stored
    if (written && staged !== null)
        await store.adopt(LevelOneRecord, key, staged)
    else {
        if (staged !== null) await fs.rm(staged, { force: true })
        if (read === 'invalid') await store.discard(LevelOneRecord, key)
    }
    if (read === 'hit') await store.touch(LevelOneRecord, key)
    clock.note('level 1', written ? `${read}, stored` : read)
    clock.note('level 1 ms', round(reply.computeMs))
    clock.note('level 1 total ms', round(reply.totalMs))
    return reply.result
}

const round = (ms: number): number => Math.round(ms * 10) / 10
