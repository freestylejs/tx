import { ModuleAnalyzer } from '@tailwind-x/frontend'
import { type TailwindHost, TxError } from '@tailwind-x/model'
import {
    ChildTailwindHost,
    defaultChildEntry,
    NodeHostSpawner,
} from '@tailwind-x/tailwind'
import type { ProjectConfig } from './config/project_config.ts'
import { PackageSources } from './packages/package_source.ts'
import { EntryPipeline, type EntryRevision } from './pipeline/entry_pipeline.ts'
import { ModuleGraph } from './pipeline/module_graph.ts'
import { TypesRun } from './pipeline/types_run.ts'
import { ProposalEngine } from './proposal/proposal_engine.ts'
import { CandidateQuery } from './queries/candidate_query.ts'
import { ClassExplainer } from './queries/class_explain.ts'
import { EnvironmentQuery } from './queries/project_environment.ts'
import { ReachableCss } from './queries/reachable_css.ts'
import type { ResolverClient } from './resolver/index.ts'
import type { Revision, SessionOptions } from './session_options.ts'
import type { FileKnowledgeStore } from './store/knowledge_store.ts'
import { QueryStore } from './store/query_store.ts'
import { TypesStage } from './types/types_stage.ts'

/** What a session is made of: its project, store and both children. */
export interface SessionInput {
    readonly root: string
    readonly config: ProjectConfig
    readonly store: FileKnowledgeStore
    readonly host: TailwindHost
    readonly resolver: ResolverClient
    readonly options: SessionOptions
}

/**
 * A session's composition (architecture §5): one pipeline over one module graph, and every stage and query that reads it.
 * `enqueue` is the session's mutation queue, which `tx package` work joins.
 */
export class SessionParts {
    readonly graph: ModuleGraph
    readonly pipeline: EntryPipeline
    readonly types: TypesStage
    readonly typesRun: TypesRun
    readonly candidates: CandidateQuery
    readonly reachable: ReachableCss
    readonly packages: PackageSources
    readonly explainer: ClassExplainer
    readonly environment: EnvironmentQuery
    readonly proposals: ProposalEngine
    readonly queryStore: QueryStore
    readonly #input: SessionInput
    readonly #enqueue: <T>(work: () => Promise<T>) => Promise<T>

    constructor(
        input: SessionInput,
        enqueue: <T>(work: () => Promise<T>) => Promise<T>
    ) {
        this.#input = input
        this.#enqueue = enqueue
        const { root, config, store, host, resolver, options } = input
        this.queryStore = new QueryStore(store, store.peek())
        this.graph = new ModuleGraph(new ModuleAnalyzer(), resolver)
        this.pipeline = new EntryPipeline(
            root,
            host,
            this.graph,
            this.queryStore,
            new Map(
                Object.entries(options.cssOverrides ?? {}).map(([id, css]) => [
                    config.entries([id])[0]!.css,
                    css,
                ])
            ),
            config.entries(undefined, options.sourceFiles)
        )
        this.candidates = new CandidateQuery(
            this.pipeline,
            undefined,
            () => (host instanceof ChildTailwindHost ? host.pid : undefined),
            () =>
                host instanceof ChildTailwindHost
                    ? host.consumeVerifiedReads()
                    : null
        )
        this.reachable = new ReachableCss(root, this.pipeline, options.now)
        this.types = new TypesStage({
            root,
            config: config.config,
            store,
            ...(options.commitFaults ? { faults: options.commitFaults } : {}),
        })
        this.typesRun = new TypesRun(this.types, this.pipeline)
        this.packages = new PackageSources(root, host, this.pipeline, enqueue)
        this.explainer = new ClassExplainer(root, host, this.pipeline)
        this.environment = new EnvironmentQuery(root, host)
        this.proposals = new ProposalEngine({
            root,
            configFile: config.file,
            config: config.config,
            resolver,
            store: store.peek(),
            spawnHost: () =>
                new ChildTailwindHost({
                    spawner: new NodeHostSpawner(defaultChildEntry(), root),
                }),
            ...(options.now ? { now: options.now } : {}),
            ...(options.proposalFaults
                ? { faults: options.proposalFaults }
                : {}),
        })
    }

    /** An entry’s committed revision; the config owns validation of its id. */
    committedEntry(entryId: string, revision: Revision | null): EntryRevision {
        this.#input.config.entries([entryId], this.#input.options.sourceFiles)
        const entry = revision?.entries.get(entryId)
        if (entry === undefined)
            throw new TxError(
                'TX0001',
                `entry ${entryId} has no committed revision`,
                { entryId }
            )
        return entry
    }

    /** Read-only entry queries wait for earlier work and peek the store. */
    queryEntry<T>(
        select: () => EntryRevision,
        work: (entry: EntryRevision) => Promise<T>
    ): Promise<T> {
        select()
        return this.#enqueue(() => this.queryStore.peek(() => work(select())))
    }
}
