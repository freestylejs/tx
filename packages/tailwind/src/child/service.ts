/**
 * What the user-code host child answers (architecture §6, §10.1): it loads states, keeps Level 1 and project knowledge built
 * from their evidence, and answers each request with a knowledge-sized record. Knowledge never leaves the host whole:
 * the session sees summaries and used classes.
 */
import path from 'node:path'
import type {
    EntrySource,
    HostRequest,
    LevelTwoIdentity,
    ReadSet,
    StoredLevelOne,
    TailwindEvidence,
    TailwindPackageRecord,
    VariantTarget,
    HostResults,
} from '@tailwind-x/model'
import { LevelOneKnowledge, LevelOneRecord } from '@tailwind-x/model'
import { digestRecord } from '../evidence/digest.ts'
import { extractEvidence } from '../evidence/extract.ts'
import { CandidateForms } from './candidate_forms.ts'
import { loadConfig } from './config.ts'
import { FactResolver } from './facts.ts'
import { deriveLevelOne, deriveLevelTwo } from './level_derivation.ts'
import { type LevelOneContext, levelOneContext } from './level_one_context.ts'
import { LevelTwoMemo } from './level_two_memo.ts'
import { Oxide } from './oxide.ts'
import type { ReadRecorder } from './recorder.ts'
import {
    HostFailureError,
    loadFailureWithReads,
    locateTailwind,
    TailwindState,
} from './state.ts'
import { readStored, writeStored } from './stored.ts'
import { NO_THEME_CONFLICTS, themeConflicts } from './theme_conflicts.ts'
import { EnvironmentNamespaces } from './environment_namespaces.ts'
import { ProjectEnvironment } from './environment.ts'
import { variantTargetsOf } from './variant_targets.ts'

/** The facts of the knowledge `facts` answers from. */
type Current = () => Promise<FactResolver>

type Answers = { [K in HostRequest['kind']]: HostResults[K] }

export class HostService {
    readonly #recorder: ReadRecorder
    #root: string | null = null
    /** The loaded project state. */
    #state: TailwindState | null = null
    #levelOne: LevelOneContext | null = null
    /** The knowledge of the last `level1` or `level2`; a `loadState` drops it. */
    #current: Current | null = null
    #evidence: {
        evidence: TailwindEvidence
        variantTargets: VariantTarget[]
    } | null = null
    #oxide: { readonly root: string; readonly oxide: Oxide } | null = null
    readonly #environment = new EnvironmentNamespaces()
    readonly #projectEnvironment: ProjectEnvironment
    /** The loaded state's entry as Tailwind compiles it: its source, then its projection with the current values. */
    #entry: EntrySource | null = null
    /** Level 2 by state identity, over the Level 1 kept in `#levelOne` (`#levelTwo`). */
    readonly #levelTwos = new LevelTwoMemo()

    constructor(recorder: ReadRecorder) {
        this.#recorder = recorder
        this.#projectEnvironment = new ProjectEnvironment(recorder, (root) =>
            this.#oxideOf(root)
        )
    }

    readSet(): ReadSet {
        return this.#recorder.readSet(this.#root, this.#packageDir())
    }

    /** The loaded state's own reads (`ReadRecorder.stateReadSet`). */
    stateReads(): ReadSet {
        return this.#recorder.stateReadSet(this.#root, this.#packageDir())
    }

    #packageDir(): string | null {
        return this.#state?.packageDir ?? this.#levelOne?.packageDir ?? null
    }

    async answer<K extends HostRequest['kind']>(
        request: Extract<HostRequest, { kind: K }>
    ): Promise<Answers[K]> {
        return (await this.#answer(request)) as Answers[K]
    }

    async #answer(
        request: HostRequest
    ): Promise<Answers[HostRequest['kind']] | LevelTwoIdentity> {
        switch (request.kind) {
            case 'loadState':
                return this.#loadState(request.root, request.entry)
            case 'level1':
                return this.#levelOneOf(
                    request.root,
                    request.stored,
                    request.prefix,
                    request.summary
                )
            case 'level2':
                return this.#levelTwo(request.summary)
            case 'themeValues':
                this.#loaded().replaceThemeValues(request.values)
                this.#entry = withValues(this.#entry, request.values)
                return {}
            case 'facts': {
                const resolver = await this.#facts()
                const wantAnswers = request.answers ?? !request.rules
                const answers = wantAnswers
                    ? resolver.answers(request.candidates, request.suggest)
                    : {}
                const orders =
                    request.bundles.length > 0
                        ? resolver.orders(request.bundles)
                        : []
                const rules = request.rules
                    ? await resolver.rules(
                          request.candidates,
                          request.committedRules
                      )
                    : undefined
                if (!request.forms)
                    return {
                        answers,
                        orders,
                        ...(rules === undefined ? {} : { rules }),
                    }
                const forms = new CandidateForms(this.#loaded().designSystem)
                return {
                    answers,
                    orders,
                    ...(rules === undefined ? {} : { rules }),
                    forms: Object.fromEntries(
                        request.candidates.map((candidate) => [
                            candidate,
                            forms.answer(candidate),
                        ])
                    ),
                }
            }
            case 'candidateForms': {
                const forms = new CandidateForms(this.#loaded().designSystem)
                return {
                    answers: Object.fromEntries(
                        request.candidates.map((candidate) => [
                            candidate,
                            forms.answer(candidate),
                        ])
                    ),
                }
            }
            case 'build':
                return { css: await this.#loaded().build(request.candidates) }
            case 'buildExact':
                return {
                    css: await this.#loaded().buildExact(
                        request.candidates,
                        request.inline
                    ),
                }
            case 'authoredCss':
                return this.#loaded().authoredCss(request.foundation)
            case 'scan':
                return {
                    candidates: (await this.#oxideOf(request.root)).scan(
                        request.files,
                        request.contents,
                        (file) => this.#recorder.readUnrecorded(file)
                    ),
                }
            case 'files':
                return {
                    files: (await this.#oxideOf(request.root)).files(
                        request.root,
                        request.sources,
                        request.auto
                    ),
                }
            case 'evidence':
                return this.#stateEvidence()
            case 'environment':
                return this.#projectEnvironment.of(
                    request.root,
                    request.packages
                )
            case 'config':
                this.#root ??= request.root
                return {
                    data: await this.#recorder.importing(request.path, () =>
                        loadConfig(request.path)
                    ),
                    readSet: this.readSet(),
                }
            case 'readSet':
                return this.readSet()
            case 'stateReads':
                return this.stateReads()
            case 'reset':
                this.#state?.resetCompiler()
                return {}
            case 'dispose':
                this.#levelTwos.clear()
                return {}
        }
    }

    async #loadState(
        root: string,
        entry: Extract<HostRequest, { kind: 'loadState' }>['entry']
    ): Promise<HostResults['loadState']> {
        this.#root = root
        this.#state = null
        this.#entry = entry
        this.#current = null
        this.#evidence = null
        this.#recorder.beginState()
        // Oxide's own load reads files (its binding, its platform probes): loaded with the state, those reads are the
        // load's, so a stored Level 2 sees no read appear after the load but one a plugin makes. A failure is
        // reported by the `scan` or `files` that needs Oxide.
        await this.#oxideOf(root).catch(() => undefined)
        const { state, sources, autoSource } = await TailwindState.load(
            root,
            entry,
            this.#recorder
        )
            .then(async (loaded) => ({
                state: loaded,
                ...(await loaded.sources()),
            }))
            .catch((error: unknown) => {
                throw loadFailureWithReads(
                    root,
                    error,
                    this.stateReads().entries
                )
            })
        this.#state = state
        const stateReads = this.stateReads()
        return {
            version: state.version,
            packageDir: state.packageDir,
            readSet: this.readSet(),
            stateReads,
            sources,
            autoSource,
            prefix: state.prefix,
            themeConflicts:
                entry.kind === 'file' && entry.theme !== undefined
                    ? themeConflicts(
                          entry.theme,
                          stateReads.entries
                              .filter(
                                  (read) =>
                                      read.kind === 'stylesheet' &&
                                      read.scope === 'user' &&
                                      read.digest !== null
                              )
                              .map((read) => {
                                  const file = path.resolve(root, read.path)
                                  const overlay =
                                      entry.text !== undefined &&
                                      file === path.resolve(root, entry.path)
                                  return {
                                      file,
                                      text: overlay
                                          ? entry.text!
                                          : this.#recorder.readUnrecorded(file),
                                  }
                              })
                      )
                    : NO_THEME_CONFLICTS,
        }
    }

    /**
     * Level 1 of the root's Tailwind, built once per package in this child: a package's files never change under a
     * live child (a changed read respawns it), so the same package directory and version answer from memory.
     * Otherwise it comes from the store record when one is given and valid, else it is derived. A `write` path gets
     * the record unless it was just read from the store.
     */
    async #levelOneOf(
        root: string,
        stored: StoredLevelOne | null,
        prefix: string | null,
        withSummary: boolean
    ): Promise<HostResults['level1']> {
        this.#root ??= root
        const { packageDir, version } = locateTailwind(root, this.#recorder)
        let read: HostResults['level1']['stored']['read'] = 'none'
        let context = this.#levelOne
        if (
            context?.packageDir !== packageDir ||
            context.version !== version ||
            context.prefix !== prefix
        ) {
            context = null
            if (stored?.read) {
                const record = readStored(
                    LevelOneRecord,
                    stored.read,
                    stored.key,
                    { read: (file) => this.#recorder.readUnrecorded(file) }
                )
                read = record === undefined ? 'invalid' : 'hit'
                if (record !== undefined)
                    context = levelOneContext(
                        { root, packageDir, version, prefix },
                        record,
                        new LevelOneKnowledge(record.evidence, record.sketches)
                    )
            }
            context ??= await this.#deriveLevelOne(
                root,
                prefix,
                stored?.key ?? null
            )
            this.#levelOne = context
            // Every kept Level 2 was derived over the Level 1 replaced here.
            this.#levelTwos.clear()
        }
        const kept = context
        this.#current = () => this.#levelOneFacts(kept)
        // Write only when no valid record is known on disk: none was there, or the one there was invalid. Level 1 kept
        // in memory beside an existing record (a reloaded state in a live child) writes nothing.
        const missing =
            stored === null || stored.read === null || read === 'invalid'
        let written = false
        if (stored?.write && missing) {
            writeStored(LevelOneRecord, stored.write, stored.key, {
                evidence: kept.evidence,
                summary: kept.summary,
                sketches: kept.knowledge.sketches(),
                surface: kept.surface,
            })
            written = true
        }
        return {
            summary: withSummary ? kept.summary : null,
            surface: kept.surface,
            stored: { read, written },
        }
    }

    /** Level 1 of the root's Tailwind from a state of its own (`deriveLevelOne`). */
    async #deriveLevelOne(
        root: string,
        prefix: string | null,
        key: string | null
    ): Promise<LevelOneContext> {
        const state = await this.#levelOneState(root, prefix)
        const tailwind = this.#tailwindOf(state)
        return deriveLevelOne({ root, prefix, key, state, tailwind })
    }

    /** Level 1's facts, loading its Tailwind state on first use when Level 1 came from the store. */
    async #levelOneFacts(context: LevelOneContext): Promise<FactResolver> {
        if (context.facts === null) {
            const state = await this.#levelOneState(
                context.root,
                context.prefix
            )
            context.facts = new FactResolver(
                state.designSystem,
                context.knowledge,
                state
            )
        }
        return context.facts
    }

    #levelOneState(
        root: string,
        prefix: string | null
    ): Promise<TailwindState> {
        const css =
            prefix === null
                ? '@import "tailwindcss";'
                : `@import "tailwindcss" prefix(${prefix});`
        return TailwindState.load(
            root,
            { kind: 'inline', css, base: root },
            this.#recorder
        )
    }

    /**
     * Level 2 of the loaded state over Level 1 (architecture §4.3), with its summary or, for a session that holds the summary
     * already, with the summary's identity alone (`summary: false`). It is derived once per state identity in this
     * child and kept (`#levelTwos`): the key holds every input of the derivation, a superset of the store's Level 2 key
     * (§7), and a derivation that read anything past the load is not kept, as the store keeps none. A kept one makes the
     * host answer facts under a new resolver over this state's own design system, as a derived one does; and
     * `namespaceChanges`, which depends on what the host has read, is asked of this state each time.
     */
    async #levelTwo(
        withSummary: boolean
    ): Promise<HostResults['level2'] | LevelTwoIdentity> {
        const state = this.#loaded()
        const levelOne = this.#levelOne
        if (levelOne === null)
            throw new HostFailureError(
                'not-loaded',
                'Level 1 is not built: ask level1 before level2'
            )
        const tailwind = this.#tailwindOf(state)
        const loadReads = this.stateReads().digest
        const key = digestRecord({
            root: this.#root,
            entry: this.#entry,
            levelOne: levelOne.evidence.digest,
            prefix: levelOne.prefix,
            packageDir: levelOne.packageDir,
            tailwind,
            reads: loadReads,
        })
        let derived = this.#levelTwos.get(key)
        if (derived === undefined)
            derived = await deriveLevelTwo({
                state,
                levelOne,
                tailwind,
                stateReads: () => this.stateReads(),
                answering: (facts) => {
                    this.#current = () => Promise.resolve(facts)
                },
            })
        else {
            const facts = new FactResolver(
                state.designSystem,
                derived.knowledge,
                state
            )
            this.#current = () => Promise.resolve(facts)
        }
        const { summary, knowledge, evidence } = derived
        const namespaceChanges = await this.#environment.changes(
            state,
            this.readSet().digest,
            evidence.namespaces,
            levelOne.evidence.namespaces
        )
        if (this.stateReads().digest === loadReads)
            this.#levelTwos.keep(key, derived)
        else this.#levelTwos.drop(key)
        if (!withSummary)
            return {
                digest: summary.digest,
                ...(summary.base === undefined ? {} : { base: summary.base }),
                ...(summary.reads === undefined
                    ? {}
                    : { reads: summary.reads }),
            }
        return {
            summary,
            surface: derived.surface,
            namespaceChanges,
            changed: [...knowledge.changed],
            added: [...knowledge.added],
            removed: [...evidence.removed],
            declared: derived.declared === null ? null : [...derived.declared],
        }
    }

    #facts(): Promise<FactResolver> {
        if (this.#current === null)
            throw new HostFailureError(
                'not-loaded',
                'no knowledge is built for the loaded state: ask level1 or level2 first'
            )
        return this.#current()
    }

    async #stateEvidence(): Promise<HostResults['evidence']> {
        if (this.#evidence !== null) return this.#evidence
        const state = this.#loaded()
        const { evidence } = extractEvidence(
            await state.pristineDesignSystem(),
            this.#tailwindOf(state)
        )
        this.#evidence = {
            evidence,
            variantTargets: variantTargetsOf(
                state.designSystem,
                evidence.variants
            ),
        }
        return this.#evidence
    }

    /** The root's Oxide, loaded once; each use touches its reads for the loaded state (`ReadRecorder.importing`). */
    #oxideOf(root: string): Promise<Oxide> {
        return this.#recorder.importing(`oxide:${root}`, async () => {
            if (this.#oxide?.root !== root)
                this.#oxide = { root, oxide: await Oxide.load(root) }
            return this.#oxide.oxide
        })
    }

    #loaded(): TailwindState {
        if (this.#state === null)
            throw new HostFailureError(
                'not-loaded',
                'no Tailwind state is loaded'
            )
        return this.#state
    }

    #tailwindOf(state: TailwindState): TailwindPackageRecord {
        return {
            version: state.version,
            packageDigest: digestRecord(
                this.#recorder.entriesUnder(state.packageDir)
            ),
        }
    }
}

/** `entry` with the projection's values half replaced (`themeValues`): the state's CSS as Tailwind compiles it now. */
function withValues(
    entry: EntrySource | null,
    values: string
): EntrySource | null {
    return entry?.kind === 'file' && entry.theme !== undefined
        ? { ...entry, theme: { tailwind: entry.theme.tailwind, values } }
        : entry
}
