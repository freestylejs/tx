/**
 * Executable guides: every marked project of the pinned guides is built by an in-process session on
 * Tailwind 4.0.0 and 4.3.5. A project builds and commits with no diagnostic, its CSS holds a rule for each `css=`
 * class, and each `run=tx` line exits 0 through the real `tx` program; a failure example (`expect=TXnnnn`) fails with
 * its code. The pin is the guide set: a pinned guide without a marked `main` project fails, and so does a guide with
 * markers that is not pinned. The markers are described in `@tailwind-x/testkit`'s `guide_projects.ts`.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type TxDiagnostic, TxError } from '@tailwind-x/model'
import { Session } from '@tailwind-x/session'
import {
    type Edge,
    edgeProject,
    type GuideProject,
    guideProjects,
    fencedBlocks,
    linkPackage,
} from '@tailwind-x/testkit'
import { describe, expect, test } from 'vitest'
import { CliProgram } from '../program.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(here, '../../../..')
const RUNTIME = path.join(REPO, 'packages/runtime')
const TAILWIND_X = path.join(REPO, 'packages/core')
const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']

/** The guides whose examples run. */
const PINNED = [
    'README.md',
    'README.ko.md',
    'docs/getting-started.md',
    'docs/guides/styling.md',
    'docs/guides/tasks/component-overrides.md',
    'docs/guides/tasks/composition.md',
    'docs/guides/tasks/conditions-and-raw-tailwind.md',
    'docs/guides/tasks/design-systems.md',
    'docs/guides/tasks/dynamic-values.md',
    'docs/guides/tasks/multiple-entries-and-tools.md',
    'docs/guides/tasks/recipes.md',
    'docs/guides/tasks/tokens-themes-dark-mode.md',
]

/** The files a guide project starts from; the guide's own files replace them. */
const DEFAULTS: Readonly<Record<string, string>> = {
    'package.json': `${JSON.stringify({ name: 'guide', version: '1.0.0', type: 'module' })}\n`,
    'src/styles.css': '@import "tailwindcss";\n',
    'src/empty.ts': 'export {}\n',
    'tx.config.ts': `export default ${JSON.stringify({
        entries: {
            app: {
                css: './src/styles.css',
                include: ['./src/**/*.{ts,tsx}'],
                output: './dist/app.css',
            },
        },
    })}\n`,
}

const read = (page: string) => readFileSync(path.join(REPO, page), 'utf8')

/** The diagnostics a build and commit of `root` report: the revision's, or the commit's refusal. */
async function built(
    root: string
): Promise<{ diagnostics: readonly TxDiagnostic[]; css: string[] }> {
    const session = await Session.start({ root, store: 'bypass' })
    try {
        const revision = await session.build()
        try {
            await session.commit(revision)
        } catch (error) {
            if (error instanceof TxError)
                return { diagnostics: error.diagnostics, css: [] }
            throw error
        }
        return {
            diagnostics: revision.diagnostics,
            css: [...revision.entries.keys()].map((entry) =>
                session.css(entry)
            ),
        }
    } catch (error) {
        if (error instanceof TxError)
            return { diagnostics: error.diagnostics, css: [] }
        throw error
    } finally {
        await session.dispose()
    }
}

async function tx(args: readonly string[], cwd: string) {
    let output = ''
    const code = await new CliProgram({
        version: '0.0.0',
        io: {
            stdout: (text) => (output += text),
            stderr: (text) => (output += text),
        },
        cwd,
        env: {},
        isTTY: false,
        startSession: (options) => Session.start(options),
    }).run(args)
    return { code, output }
}

/** Whether `css` holds a rule whose selector names `name` as a class. */
const hasRule = (css: string, name: string) =>
    css.includes(`.${name.replace(/[^\w-]/gu, (c) => `\\${c}`)}`)

describe('the guide pin', () => {
    test('every pinned guide has a marked main project; every guide with markers is pinned', () => {
        expect(
            PINNED.filter((page) => !guideProjects(read(page)).has('main'))
        ).toEqual([])
        const marked = [
            'README.md',
            'README.ko.md',
            ...readdirSync(path.join(REPO, 'docs'), {
                recursive: true,
                encoding: 'utf8',
            })
                .filter((file) => file.endsWith('.md'))
                .map((file) => path.join('docs', file)),
        ]
            .filter((page) => guideProjects(read(page)).size > 0)
            .sort()
        expect(marked).toEqual([...PINNED].sort())
    })

    test('complete authoring examples have file markers and are not silently skipped', () => {
        const skipped = PINNED.flatMap((page) =>
            fencedBlocks(read(page))
                .filter((block) =>
                    /from ["']@tailwind-x\/core(?:\/entries\/[^"']+)?["']/u.test(
                        block.text
                    )
                )
                .filter((block) => !/(?:^|\s)file=/u.test(block.info))
                .map((block) => `${page}:${block.line}`)
        )
        expect(skipped).toEqual([])
    })
})

/** What a guide project does that it should not: an empty list when it builds, fails and runs as the guide says. */
async function problems(edge: Edge, project: GuideProject): Promise<string[]> {
    const root = edgeProject(edge, { ...DEFAULTS, ...project.files })
    linkPackage(root, '@tailwind-x/runtime', RUNTIME)
    linkPackage(root, '@tailwind-x/core', TAILWIND_X)
    const { diagnostics, css } = await built(root)
    const reported = diagnostics.map((d) => `${d.code} ${d.message}`)
    if (project.expected !== null)
        return diagnostics.some((d) => d.code === project.expected)
            ? []
            : [`no ${project.expected}: ${reported.join('; ') || 'it builds'}`]
    if (reported.length > 0) return reported
    const found = project.css
        .filter((name) => !css.some((text) => hasRule(text, name)))
        .map((name) => `no rule for .${name}`)
    for (const run of project.runs)
        for (const args of run.commands) {
            const result = await tx(args, root)
            const line = `tx ${args.join(' ')} (line ${run.line})`
            if (run.expected === null && result.code !== 0)
                found.push(`${line} exited ${result.code}: ${result.output}`)
            if (
                run.expected !== null &&
                (result.code === 0 || !result.output.includes(run.expected))
            )
                found.push(`${line} did not fail with ${run.expected}`)
        }
    return found
}

for (const edge of EDGES)
    for (const page of PINNED)
        describe(`Tailwind ${edge}, ${page}`, () => {
            for (const project of guideProjects(read(page)).values())
                test(`${project.name} ${project.expected ? `fails with ${project.expected}` : 'builds'}`, async () => {
                    expect(await problems(edge, project)).toEqual([])
                }, 120_000)
        })
