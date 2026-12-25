/**
 * TX1407: the theme namespaces a utility root requests, recorded in the composed state (the entry CSS with
 * its projection) and in the environment state (the entry CSS alone), must agree, or a token would reach classes the
 * entry does not have. Level 1's roots are Tailwind's own code and request the same namespaces in every state, so
 * only the project's roots are compared: those Level 1 lacks or records otherwise (`@utility`, plugins). Their
 * environment records depend on the files the load read, never on the projection, so they are kept by the read set's
 * digest: a token edit computes nothing here.
 */
import type {
    NamespaceGroupRecord,
    RootNamespaceRecord,
} from '@tailwind-x/model'
import { namespacesOf } from '../evidence/state_records.ts'
import type { TailwindState } from './state.ts'

/** A root whose requests differ with and without the projection. */
export interface NamespaceChange {
    readonly root: string
    readonly composed: readonly NamespaceGroupRecord[]
    readonly environment: readonly NamespaceGroupRecord[]
}

export class EnvironmentNamespaces {
    #kept: {
        readonly key: string
        readonly byRoot: Map<string, readonly NamespaceGroupRecord[]>
    } | null = null

    /** The project's roots whose records differ; nothing when the state has no projection or the project no roots. */
    async changes(
        state: TailwindState,
        readSetDigest: string,
        composed: readonly RootNamespaceRecord[],
        levelOne: readonly RootNamespaceRecord[]
    ): Promise<NamespaceChange[]> {
        if (!state.hasTheme) return []
        const ofLevelOne = new Map(
            levelOne.map((record) => [
                record.root,
                JSON.stringify(record.groups),
            ])
        )
        const project = composed.filter(
            (record) =>
                ofLevelOne.get(record.root) !== JSON.stringify(record.groups)
        )
        if (project.length === 0) return []
        if (this.#kept?.key !== readSetDigest)
            this.#kept = { key: readSetDigest, byRoot: new Map() }
        const { byRoot } = this.#kept
        const missing = project
            .map((record) => record.root)
            .filter((root) => !byRoot.has(root))
        if (missing.length > 0) {
            const environment = new Map(
                namespacesOf(
                    await state.environmentDesignSystem(),
                    missing
                ).map((record) => [record.root, record.groups])
            )
            for (const root of missing)
                byRoot.set(root, environment.get(root) ?? [])
        }
        return project.flatMap((record) => {
            const environment = byRoot.get(record.root) ?? []
            return JSON.stringify(environment) === JSON.stringify(record.groups)
                ? []
                : [{ root: record.root, composed: record.groups, environment }]
        })
    }
}
