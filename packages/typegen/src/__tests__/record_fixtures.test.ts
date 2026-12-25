/**
 * Records the typegen fixtures through the real user-code host, once per Tailwind edge: the Level 1 catalogue summary
 * and theme surface, the key of every probe `Typegen.plan` asks for plus the I8 sample classes, and the fact of each
 * variable probe that qualifies its root (`widestRoot` reads it). Then the token entry (`support/token_entry.ts`): its
 * modules through the frontend and the compiler's theme pass over Level 1's surface, the state loaded with the
 * projection, and Level 2's summary, surface and probe answers. Run with `TX_RECORD=1` after a change to the
 * plan or the host; the other typegen tests read the recordings and never start Tailwind. It prints the probe counts
 * and the time the host takes to answer them.
 */
import { writeFileSync } from 'node:fs'
import { afterAll, expect, test } from 'vitest'
import { ThemePass, type ThemePassInput } from '@tailwind-x/compiler'
import {
    authoringKeyName,
    type ClassFact,
    type FactAnswer,
    ownValue,
    type TailwindHost,
    tokenQualifies,
} from '@tailwind-x/model'
import {
    DynamicKeyTable,
    probeAnswers,
    TokenKeyTable,
    Typegen,
} from '../index.ts'
import { EDGES, fixturePath, SAMPLE_CLASSES } from './support/fixtures.ts'
import { TOKEN_SOURCES } from './support/token_entry.ts'

/** The tailwind package's live-test helpers, loaded by path so this package's type check stays inside its sources. */
const HELPERS = '../../../tailwind/src/__tests__/fixture_project.ts'
/** The frontend, by path for the same reason: the recorder analyzes the token entry's modules. */
const FRONTEND = '../../../frontend/src/index.ts'

const cleanup: (() => unknown)[] = []
afterAll(async () => {
    for (const step of cleanup.toReversed()) await step()
})

interface LiveProject {
    readonly root: string
    linkPackage(edge: string, name: string): void
    entry(): { readonly kind: 'file'; readonly path: string }
    dispose(): void
}

type LiveHost = Pick<
    TailwindHost,
    'loadState' | 'level1' | 'level2' | 'facts' | 'dispose'
>

async function live() {
    return (await import(HELPERS)) as {
        FixtureProject: {
            create(edge: string, files: Record<string, string>): LiveProject
        }
        hostFor(project: LiveProject): LiveHost
    }
}

/** The frontend's analysis of a module, as the theme pass takes it. */
type ModuleAnalysis =
    ThemePassInput['modules'] extends ReadonlyMap<string, infer Analysis>
        ? Analysis
        : never

/** A fact when it qualifies for its own key (`tokenQualifies`), else `null`: what `TokenKeyTable` reads of it. */
function qualifyingFact(answer: FactAnswer | undefined): ClassFact | null {
    if (answer?.ok !== true) return null
    const fact = answer.used.fact
    return tokenQualifies(fact, authoringKeyName(fact.key)) ? fact : null
}

test.skipIf(process.env.TX_RECORD !== '1').each(EDGES)(
    'record the summary and the probe answers on Tailwind %s',
    async (edge) => {
        const { FixtureProject, hostFor } = await live()
        const project = FixtureProject.create(edge, {
            'entry.css': '@import "tailwindcss";\n',
        })
        project.linkPackage(edge, '@tailwindcss/oxide')
        const host = hostFor(project)
        cleanup.push(
            () => host.dispose(),
            () => project.dispose()
        )
        await host.loadState(project.root, project.entry())
        const levelOne = (await host.level1(project.root, { summary: true }))
            .result
        const summary = levelOne.summary!
        const variableProbes = new DynamicKeyTable(summary).probes()
        const plan = new Typegen().plan(summary, {
            projection: { tokens: [] },
            surface: levelOne.surface,
        })
        const formProbes = [
            ...new Set([
                ...plan.filter(
                    (candidate) => !variableProbes.includes(candidate)
                ),
                ...SAMPLE_CLASSES,
            ]),
        ]
        // The variable probes are asked on their own after the others, so their time is what they add to a prepare.
        const timed = async (list: readonly string[]) => {
            const started = performance.now()
            const { answers } = (await host.facts(list)).result
            return { answers, ms: performance.now() - started }
        }
        const forms = await timed(formProbes)
        const variables = await timed(variableProbes)
        const answers = probeAnswers({
            ...forms.answers,
            ...variables.answers,
        })
        const candidates = [...new Set([...plan, ...SAMPLE_CLASSES])]
        const recorded = Object.fromEntries(
            candidates.map((candidate) => [candidate, answers.key(candidate)])
        )
        const admissions = Object.fromEntries(
            candidates.map((candidate) => [
                candidate,
                answers.admission(candidate),
            ])
        )
        writeFileSync(
            fixturePath(`admissions-${edge}.json`),
            `${JSON.stringify(admissions)}\n`
        )
        const qualified = Object.fromEntries(
            variableProbes.map((candidate) => [
                candidate,
                answers.variable(candidate),
            ])
        )
        writeFileSync(
            fixturePath(`summary-${edge}.json`),
            `${JSON.stringify(summary)}\n`
        )
        writeFileSync(
            fixturePath(`surface-${edge}.json`),
            `${JSON.stringify(levelOne.surface, null, 1)}\n`
        )
        writeFileSync(
            fixturePath(`probes-${edge}.json`),
            `${JSON.stringify(recorded, null, 1)}\n`
        )
        writeFileSync(
            fixturePath(`variables-${edge}.json`),
            `${JSON.stringify(qualified, null, 1)}\n`
        )
        process.stdout.write(
            `[record ${edge}] ${summary.classes.length} classes, ${candidates.length} probes; form probes ${formProbes.length} in ${forms.ms.toFixed(0)} ms, variable probes ${variableProbes.length} in ${variables.ms.toFixed(0)} ms, ${new DynamicKeyTable(summary).answer((candidate) => qualified[candidate] ?? null).length} dynamic keys\n`
        )
        expect(summary.classes.length).toBeGreaterThan(10_000)
    },
    300_000
)

test.skipIf(process.env.TX_RECORD !== '1').each(EDGES)(
    'record the token entry on Tailwind %s',
    async (edge) => {
        const { FixtureProject, hostFor } = await live()
        const { analyzeModule } = (await import(FRONTEND)) as {
            analyzeModule(
                text: string,
                options: { fileName: string }
            ): ModuleAnalysis
        }
        const project = FixtureProject.create(edge, {
            'entry.css': '@import "tailwindcss";\n',
        })
        project.linkPackage(edge, '@tailwindcss/oxide')
        const host = hostFor(project)
        cleanup.push(
            () => host.dispose(),
            () => project.dispose()
        )
        // Level 1's surface from the state without a projection; the theme pass reads it.
        await host.loadState(project.root, project.entry())
        const levelOne = (await host.level1(project.root, { summary: false }))
            .result
        const files = Object.keys(TOKEN_SOURCES).map(
            (file) => `${project.root}/${file}`
        )
        const modules = new Map(
            Object.entries(TOKEN_SOURCES).map(([file, text]) => [
                `${project.root}/${file}`,
                analyzeModule(text, { fileName: `${project.root}/${file}` }),
            ])
        )
        const links = new Map(
            files.map((file) => [
                file,
                new Map(
                    files.map((other) => [
                        `./${other.slice(other.lastIndexOf('/') + 1)}`,
                        other,
                    ])
                ),
            ])
        )
        const pass = new ThemePass({
            entry: 'app',
            modules,
            links,
            surface: levelOne.surface,
            scope: 'app',
            root: project.root,
        }).project()
        expect(pass.diagnostics).toEqual([])
        const { projection } = pass
        await host.loadState(project.root, {
            ...project.entry(),
            theme: { tailwind: projection.tailwind, values: projection.values },
        })
        await host.level1(project.root, { summary: false })
        const composed = (await host.level2()).result
        const theme = { projection, surface: composed.surface }
        const plan = new Typegen().plan(composed.summary, theme)
        const variableProbes = new Set(
            new DynamicKeyTable(composed.summary).probes()
        )
        const tokenProbes = new Set(
            new TokenKeyTable(composed.summary, projection.tokens).probes()
        )
        const started = performance.now()
        const { answers } = (await host.facts(plan)).result
        const ms = performance.now() - started
        const probe = probeAnswers(answers)
        const pick = <T>(
            filter: (candidate: string) => boolean,
            read: (candidate: string) => T
        ) =>
            Object.fromEntries(
                plan
                    .filter(filter)
                    .map((candidate) => [candidate, read(candidate)])
            )
        const recording = {
            projection,
            summary: composed.summary,
            surface: composed.surface,
            keys: pick(
                (candidate) =>
                    !variableProbes.has(candidate) &&
                    !tokenProbes.has(candidate),
                probe.key
            ),
            admissions: pick(
                (candidate) =>
                    !variableProbes.has(candidate) &&
                    !tokenProbes.has(candidate),
                probe.admission
            ),
            variables: pick(
                (candidate) => variableProbes.has(candidate),
                probe.variable
            ),
            tokens: pick(
                (candidate) => tokenProbes.has(candidate),
                (candidate) => qualifyingFact(ownValue(answers, candidate))
            ),
        }
        writeFileSync(
            fixturePath(`tokens-${edge}.json`),
            `${JSON.stringify(recording)}\n`
        )
        process.stdout.write(
            `[record ${edge} tokens] ${projection.tokens.length} tokens, ${composed.summary.classes.length} classes, ${plan.length} probes (${tokenProbes.size} token classes) in ${ms.toFixed(0)} ms\n`
        )
        expect(projection.tokens.length).toBe(34)
    },
    300_000
)
