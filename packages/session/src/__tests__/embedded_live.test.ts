/**
 * Live tier: embedded frontends through the real session and children on the Tailwind edges (architecture §10.3). One file
 * per format takes part like a `.ts` module: its script regions compile (a static fold, a style imported from a `.ts`
 * module, a `.ts` module importing a Svelte module script), the CSS holds TX's classes and the raw classes of the
 * templates (Tailwind scans the markup in full), and each residual stays a file its framework compiler reads, with the
 * runtime import inside its module code.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { ModuleAnalyzer } from '@tailwind-x/frontend'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, expect, test } from 'vitest'
import { Session } from '../session.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const IMPORT = "import { tx } from '@tailwind-x/core'"
const ARCHIVED = `<!--\n<script lang="ts">\n${IMPORT}\nconst archived = tx.style({ padding: 'p-4' })\nconst pick = () => { return tx.className(archived) }\n</script>\n-->\n`

const FILES = {
    'src/styles.ts': `${IMPORT}\n\nexport const shared = tx.create({ card: { padding: 'p-6' }, on: { padding: 'p-8' } })\n`,
    'src/Card.vue': `${ARCHIVED}<script setup lang="ts">
${IMPORT}
import { shared } from './styles.ts'
const own = tx.create({ box: { display: 'grid' } })
const name = tx.className(own.box, shared.card)
const pick = (on: boolean, xstyle?: unknown) => tx.className(shared.card, on && shared.on, xstyle)
</script>
<template>
  <div :class="name" class="underline">{{ pick(true) }}</div>
</template>
`,
    'src/Card.svelte': `${ARCHIVED}<script module lang="ts">
${IMPORT}
export const svelteStyles = tx.create({ card: { display: 'inline-flex' } })
const name = tx.className(svelteStyles.card)
export const moduleName = () => name
</script>
<script lang="ts">
  const svelteStyles = tx.create({ card: { display: 'block' } })
  const name = tx.className(svelteStyles.card)
</script>
<div class={name}><span class="italic">x</span></div>
`,
    'src/Card.astro': `---
${IMPORT}
const styles = tx.create({ card: { display: 'table' } })
const name = tx.className(styles.card)
---
<div class={name}><span class="line-through">x</span></div>
`,
    'src/Card.mdx': `${IMPORT}
export const styles = tx.create({ card: { display: 'contents' } })
export const name = tx.className(styles.card)

# Card

<div className={name}><span className="uppercase">x</span></div>
`,
    'src/use.ts': `${IMPORT}\nimport { svelteStyles } from './Card.svelte'\n\nexport const fromSvelte = tx.className(svelteStyles.card)\n`,
}

/** A line of each file's markup that the residual keeps as written. */
const MARKUP: Readonly<Record<string, string>> = {
    'src/Card.vue': '<template>',
    'src/Card.svelte': '<span class="italic">x</span></div>',
    'src/Card.astro': '<span class="line-through">x</span></div>',
    'src/Card.mdx':
        '# Card\n\n<div className={name}><span className="uppercase">x</span></div>',
}

const hasRule = (css: string, name: string) => css.includes(`.${name}`)

for (const edge of EDGES)
    describe(`embedded frontends on Tailwind ${edge}`, () => {
        test('one file per format compiles, links with .ts modules, and its markup is scanned in full', async () => {
            const root = edgeProject(edge, {
                'tx.config.ts': `export default {
    entries: {
      app: {
        css: './src/app.css',
        include: ['./src/**/*.{ts,vue,svelte,astro,mdx}'],
        output: './dist/app.css',
      },
    },
}
`,
                'src/app.css': '@import "tailwindcss";\n',
                ...FILES,
            })
            const session = await Session.start({ root })
            try {
                const revision = await session.build()
                assert.deepEqual(revision.diagnostics, [])
                await session.commit(revision)
                const css = session.css()
                for (const name of [
                    'grid',
                    'p-6',
                    'p-8',
                    'inline-flex',
                    'block',
                    'table',
                    'contents',
                    'underline',
                    'italic',
                    'line-through',
                    'uppercase',
                ])
                    assert.ok(
                        hasRule(css, name),
                        `${edge}: .${name} in the CSS`
                    )
                const analyzer = new ModuleAnalyzer({ capacity: 0 })
                for (const name of Object.keys(FILES)) {
                    const file = path.join(root, name)
                    const residual = session.transform(file)?.code ?? null
                    assert.ok(residual !== null, `${name} is compiled`)
                    const commented =
                        name.endsWith('.vue') || name.endsWith('.svelte')
                    if (commented)
                        assert.ok(
                            residual.startsWith(ARCHIVED),
                            `${name} keeps its comment`
                        )
                    assert.doesNotMatch(
                        commented ? residual.slice(ARCHIVED.length) : residual,
                        /\btx\.|from '@tailwind-x\/core'/u,
                        name
                    )
                    const again = analyzer.analyze(file, residual)
                    assert.deepEqual(
                        again.diagnostics,
                        [],
                        `${name}: the residual parses`
                    )
                    const markup = MARKUP[name]
                    if (markup)
                        assert.ok(
                            residual.includes(markup),
                            `${name} keeps its markup`
                        )
                }
                const vue = session.transform(
                    path.join(root, 'src/Card.vue')
                )!.code
                assert.match(vue, /"grid p-6"/u)
                assert.match(
                    vue,
                    /\nimport \* as __txRuntime from "@tailwind-x\/runtime\/merge";\n<\/script>\n<template>/u,
                    'the runtime import closes the <script>'
                )
                assert.match(
                    vue,
                    /<div :class="name" class="underline">\{\{ pick\(true\) \}\}<\/div>/u
                )
                assert.match(
                    session.transform(path.join(root, 'src/use.ts'))!.code,
                    /"inline-flex"/u
                )
                const svelte = session.transform(
                    path.join(root, 'src/Card.svelte')
                )?.code
                assert.ok(svelte !== undefined)
                assert.match(svelte, /const name = "inline-flex"/u)
                assert.match(svelte, /const name = "block"/u)
                assert.match(
                    session.transform(path.join(root, 'src/Card.astro'))!.code,
                    /"table"/u
                )
                assert.match(
                    session.transform(path.join(root, 'src/Card.mdx'))!.code,
                    /"contents"/u
                )
            } finally {
                await session.dispose()
            }
        }, 180_000)

        test('Svelte’s nested structured data is preserved by both the framework compiler and the session', async () => {
            const markup =
                '<svelte:head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","name":"tx.style({})"}</script></svelte:head>'
            const source = `<script module>\n${IMPORT}\nexport const article = tx.style({ padding: 'p-4' })\n</script>\n<script>const cls = tx.className(article)</script>\n${markup}\n<h1 class={cls}>Article</h1>`
            const compile = (input: string) =>
                execFileSync(
                    process.execPath,
                    [
                        '-e',
                        "const {compile}=require('svelte/compiler');console.log(compile(process.argv[1],{filename:'Article.svelte',generate:'server'}).js.code)",
                        input,
                    ],
                    { encoding: 'utf8' }
                )
            expect(compile(source)).toContain('application/ld+json')
            const root = edgeProject(edge, {
                'tx.config.ts':
                    "export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.svelte'], output: './dist/app.css' } } }",
                'src/app.css': '@import "tailwindcss";\n',
                'src/Article.svelte': source,
            })
            const session = await Session.start({ root })
            try {
                const revision = await session.build()
                expect(revision.diagnostics).toEqual([])
                await session.commit(revision)
                const residual = session.transform(
                    path.join(root, 'src/Article.svelte')
                )?.code
                expect(residual).toContain(markup)
                expect(residual).toContain('const cls = "p-4"')
                expect(compile(residual ?? '')).toContain('application/ld+json')
                expect(session.css()).toContain('.p-4')
            } finally {
                await session.dispose()
            }
        }, 180_000)

        test('Svelte’s implicit closing tags preserve actual component script ownership', async () => {
            const data =
                '<svelte:head><script type="application/ld+json">{"@type":"Article","name":"tx.style({})"}</script></svelte:head>'
            const markup = [
                '<p>Article\n<div>Summary</div>',
                '<p>Article</p>\n<div>Summary</div>',
                '<p>Article<hr>',
                '<li>One<li>Two</li>',
                '<option>One<option>Two</option>',
                '<table><tbody><tr><td>One<td>Two</table>',
                '<dl><dt>Title<dd>Text</dl>',
            ]
            const files = Object.fromEntries(
                markup.map((fragment, index) => [
                    `src/Article-${index}.svelte`,
                    `${data}\n${fragment}\n<script>\n${IMPORT}\nconst s = tx.style({ padding: 'p-6' })\nconst c = tx.className(s)\n</script>\n<div class={c}>Article</div>`,
                ])
            )
            const compile = (sources: readonly string[]) =>
                execFileSync(
                    process.execPath,
                    [
                        '-e',
                        "const {compile}=require('svelte/compiler'); for (const source of JSON.parse(process.argv[1])) { const result=compile(source,{filename:'Article.svelte',generate:'server',modernAst:true}); if (!result.ast.instance || !result.js.code.includes('application/ld+json')) throw Error('Lost script or data'); }",
                        JSON.stringify(sources),
                    ],
                    { encoding: 'utf8' }
                )
            compile(Object.values(files))
            const root = edgeProject(edge, {
                'tx.config.ts':
                    "export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.svelte'], output: './dist/app.css' } } }",
                'src/app.css': '@import "tailwindcss";\n',
                ...files,
            })
            const session = await Session.start({ root })
            try {
                const revision = await session.build()
                expect(revision.diagnostics).toEqual([])
                await session.commit(revision)
                const residuals = Object.keys(files).map((file) => {
                    const residual = session.transform(
                        path.join(root, file)
                    )?.code
                    expect(residual).toContain(data)
                    expect(residual).toContain('const c = "p-6"')
                    return residual ?? ''
                })
                compile(residuals)
                expect(session.css()).toContain('.p-6')
            } finally {
                await session.dispose()
            }
        }, 180_000)

        test('Excluded Astro and nested Svelte programs guard their own facade imports', async () => {
            const root = edgeProject(edge, {
                'tx.config.ts':
                    "export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.{astro,svelte}'], output: './dist/app.css' } } }",
                'src/app.css': '@import "tailwindcss";\n',
                'src/Named.astro': `<script>\n${IMPORT}\ntx.style({ padding: 'p-4' })\n</script>`,
                'src/Alias.astro': `---\nconst title = "Article"\n---\n<script>\nimport { tx as styler } from '@tailwind-x/core'\nstyler.className(null)\n</script>`,
                'src/Nested.svelte': `<p>Article<div><script>import { tx as styler } from '@tailwind-x/core'\nstyler.className(null)\n</script></div>\n<script>const c = 1</script>`,
            })
            const session = await Session.start({ root })
            try {
                const revision = await session.build()
                expect(
                    revision.diagnostics
                        .map((diagnostic) => [
                            diagnostic.code,
                            diagnostic.location?.line,
                            diagnostic.location?.column,
                        ])
                        .sort()
                ).toEqual([
                    ['TX1501', 2, 1],
                    ['TX1501', 6, 1],
                    ['TX1504', 3, 1],
                ])
                await expect(session.commit(revision)).rejects.toThrow(
                    /TX150[14]/u
                )
            } finally {
                await session.dispose()
            }
        }, 180_000)

        test('a tx use in a template is TX1501 at its place, and nothing is committed', async () => {
            const root = edgeProject(edge, {
                'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.vue'], output: './dist/app.css' } } }\n`,
                'src/app.css': '@import "tailwindcss";\n',
                'src/Bad.vue': `<script setup lang="ts">\n${IMPORT}\nconst s = tx.create({ a: { display: 'flex' } })\n</script>\n<template><div :class="tx.className(s.a)" /></template>\n`,
            })
            const session = await Session.start({ root })
            try {
                const revision = await session.build()
                assert.deepEqual(
                    revision.diagnostics.map((diagnostic) => [
                        diagnostic.code,
                        path.relative(root, diagnostic.location!.file),
                        diagnostic.location!.line,
                        diagnostic.location!.column,
                    ]),
                    [['TX1501', 'src/Bad.vue', 5, 24]]
                )
                await assert.rejects(session.commit(revision), /TX1501/u)
            } finally {
                await session.dispose()
            }
        }, 180_000)
    })
