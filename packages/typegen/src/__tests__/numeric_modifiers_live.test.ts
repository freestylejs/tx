import type { TailwindHost } from '@tailwind-x/model'
import { expect, test } from 'vitest'
import { probeAnswers, Typegen } from '../index.ts'
import { typeCheck } from './support/type_check.ts'

// Load the live host by path so this package's type check stays inside its sources.
const HELPERS = '../../../tailwind/src/__tests__/fixture_project.ts'

interface Project {
    readonly root: string
    linkPackage(edge: string, name: string): void
    entry(): { readonly kind: 'file'; readonly path: string }
    dispose(): void
}

const EDGES = ['4.0.0', '4.3.5']

/** The type check of `source` against the types the live host gives the entry stylesheet `css` on Tailwind `edge`. */
async function checked(edge: string, css: string, source: readonly string[]) {
    const { FixtureProject, hostFor } = (await import(HELPERS)) as {
        FixtureProject: {
            create(edge: string, files: Record<string, string>): Project
        }
        hostFor(project: Project): TailwindHost
    }
    const project = FixtureProject.create(edge, { 'entry.css': css })
    project.linkPackage(edge, '@tailwindcss/oxide')
    const host = hostFor(project)
    try {
        await host.loadState(project.root, project.entry())
        await host.level1(project.root, { summary: false })
        const { summary, surface } = (await host.level2()).result
        const theme = { projection: { tokens: [] }, surface }
        const typegen = new Typegen()
        const plan = typegen.plan(summary, theme)
        const { answers } = (await host.facts(plan)).result
        const catalogue = typegen.catalogue(
            summary,
            probeAnswers(answers),
            theme
        )
        const generated = [
            ...catalogue.files,
            ...typegen.entries({
                defaultEntry: 'app',
                entries: [{ id: 'app', catalogue }],
            }),
        ]
        return typeCheck(generated, {
            'case.ts': [
                'import { tx } from "@tailwind-x/core";',
                ...source,
            ].join('\n'),
        }).diagnostics
    } finally {
        await host.dispose()
        project.dispose()
    }
}

test.each(EDGES)(
    'a numeric-only utility with a named modifier types under its emitting key on Tailwind %s',
    async (edge) => {
        expect(
            await checked(
                edge,
                '@import "tailwindcss";\n' +
                    '@theme { --gap-mod-roomy: 3rem; }\n' +
                    '@utility custom-pad-* { padding: calc(--value(integer) * 1px); margin: --modifier(--gap-mod-*); }\n',
                [
                    'tx.style({ padding: "custom-pad-7/roomy" });',
                    '// @ts-expect-error A modifier does not move a class to another key.',
                    'tx.style({ margin: "custom-pad-7/roomy" });',
                ]
            )
        ).toEqual([])
    },
    120_000
)

test.each(EDGES)(
    'a color takes its opacity modifier under a key whose first class of the root is a number on Tailwind %s',
    async (edge) => {
        expect(
            await checked(
                edge,
                '@import "tailwindcss";\n@theme { --color-brand: #2563eb; }\n',
                [
                    'tx.style({ boxShadow: ["ring-2", "ring-brand/40"] });',
                    'tx.style({ boxShadow: ["ring-2", "ring-red-500/30"] });',
                    'tx.style({ backgroundColor: "bg-brand/40" });',
                ]
            )
        ).toEqual([])
    },
    120_000
)
