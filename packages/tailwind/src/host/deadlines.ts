import type { HostRequestKind } from '@tailwind-x/model'

export type HostDeadlines = Readonly<Record<HostRequestKind, number>>

export const DEFAULT_HOST_DEADLINES: HostDeadlines = {
    loadState: 30_000,
    level1: 60_000,
    level2: 60_000,
    themeValues: 5_000,
    facts: 10_000,
    build: 10_000,
    // A fresh compile of the entry CSS, plugins included: a state load's budget.
    buildExact: 30_000,
    authoredCss: 30_000,
    scan: 30_000,
    files: 30_000,
    evidence: 60_000,
    // Imports Tailwind and loads Oxide, as a state load does.
    environment: 30_000,
    config: 10_000,
    readSet: 5_000,
    stateReads: 5_000,
    candidateForms: 10_000,
    reset: 5_000,
    dispose: 2_000,
}
