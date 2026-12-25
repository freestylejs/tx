/** Fixtures on the repository's pinned Tailwind edges, as the live tests run them. */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
    type ClassUniverse,
    type Edge,
    edgePackage,
    edgeProject,
    InstalledTailwind,
    UniverseOracle,
} from '@tailwind-x/testkit'
import { STORE_DIRECTORY } from '../../../store/knowledge_store.ts'
import { shownFindings } from './comparison.ts'
import { DEFAULT_FIXTURE, fixtureFiles, type OfferFixture } from './fixtures.ts'
import { type FixtureReport, runFixture } from './harness.ts'

export const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

/**
 * One edge's oracle, the whole cross of its stock stylesheet, asked once, and a knowledge store: each fixture starts from
 * the store the ones before it left, as a project does that shares a cache. `offered_state_live.test.ts` shows that a
 * store changes nothing, and the canary runs each fixture without one.
 */
export class EdgeRun {
    readonly edge: Edge
    readonly oracle: UniverseOracle
    readonly #store: string
    #baseline: Promise<ClassUniverse> | null = null

    constructor(edge: Edge) {
        this.#store = fs.mkdtempSync(path.join(os.tmpdir(), 'tx-offers-store-'))
        this.edge = edge
        this.oracle = new UniverseOracle(
            new InstalledTailwind(edgePackage(edge, 'tailwindcss'))
        )
    }

    baseline(): Promise<ClassUniverse> {
        return (this.#baseline ??= this.oracle.classes(
            {
                base: this.oracle.install.directory,
                css: '@import "tailwindcss";\n',
            },
            { kind: 'full' }
        ))
    }

    /**
     * A fixture's report, from a project of this edge that is removed with the test. The stock fixture asks the whole
     * cross itself, and its answer is the baseline of the ones after it.
     */
    async report(fixture: OfferFixture): Promise<FixtureReport> {
        const whole = fixture === DEFAULT_FIXTURE
        const root = edgeProject(this.edge, fixtureFiles(fixture))
        const store = path.join(root, STORE_DIRECTORY)
        fs.cpSync(this.#store, store, { recursive: true })
        const report = await runFixture({
            oracle: this.oracle,
            fixture,
            root,
            scope: whole
                ? { kind: 'full' }
                : { kind: 'changed', baseline: await this.baseline() },
        })
        fs.cpSync(store, this.#store, { recursive: true })
        if (whole) this.#baseline = Promise.resolve(report.universe)
        if (process.env['TX_OFFERS_PRINT'] === '1')
            process.stdout.write(`${reportText(report)}\n`)
        return report
    }

    dispose(): void {
        fs.rmSync(this.#store, { recursive: true, force: true })
    }
}

/** A report as text: what was checked, how long it took, and every finding. */
export const reportText = (report: FixtureReport): string =>
    [
        `${report.tailwind} ${report.fixture}: ${JSON.stringify(report.counts)} ${JSON.stringify(report.ms)}`,
        ...shownFindings(report.findings).map((line) => `  ${line}`),
    ].join('\n')
