import { expect, test } from 'vitest'
import { ModuleAnalyzer } from '../../analysis/module_analyzer.ts'
import { EmbeddedFile } from '../index.ts'

const analyzer = new ModuleAnalyzer({ capacity: 0 })
const IMPORT = "import { tx } from '@tailwind-x/core'"

const DATA =
    '<script type="application/ld+json">{"name":"tx.style({})","@type":"Article"}</script>'

test('Svelte’s component programs are only root scripts, including after markup', () => {
    const module = `<script module>${IMPORT}\nexport const card = tx.style({ padding: 'p-4' })</script>`
    const instance = '<script>const name = tx.className(card)</script>'
    const markup = `<svelte:head>${DATA}</svelte:head>\n{#if true}<div>${DATA}</div>{/if}\n<br>\n`
    const source = markup + module + instance + '<h1 class={name}>Article</h1>'
    const regions = EmbeddedFile.of('Article.svelte', source)?.regions
    expect(regions?.scripts.map((region) => region.label)).toEqual([
        'module-script',
        'instance-script',
    ])
    const analysis = analyzer.analyze('Article.svelte', source)
    expect(analysis.diagnostics).toEqual([])
    expect(analysis.calls.map((call) => call.method)).toEqual([
        'style',
        'className',
    ])
    expect(analysis.projection.startsWith(markup)).toBe(true)
})

test('Svelte’s implicit closure does not turn nested scripts into component programs', () => {
    const markup = `<p>Article<div>${DATA}<script>import { tx as styler } from '@tailwind-x/core'
styler.className(null)</script></div>`
    const source =
        markup +
        `<script>${IMPORT}\nconst card = tx.style({ padding: 'p-6' })</script>`
    const regions = EmbeddedFile.of('Article.svelte', source)?.regions
    expect(regions?.scripts.map((region) => region.label)).toEqual([
        'instance-script',
    ])
    const analysis = analyzer.analyze('Article.svelte', source)
    expect(analysis.calls.map((call) => call.method)).toEqual(['style'])
    expect(analysis.diagnostics.map((d) => [d.code, d.location?.line])).toEqual(
        [['TX1501', 2]]
    )
})

test('Svelte’s real root script syntax errors remain diagnostics', () => {
    const source = `<svelte:head>${DATA}</svelte:head>\n<script>const = ;</script>`
    expect(
        analyzer
            .analyze('Article.svelte', source)
            .diagnostics.map((d) => [d.code, d.location?.line])
    ).toEqual([['TX1504', 2]])
})

test('Astro’s script attributes are not recognized inside unrelated attribute values', () => {
    const source = `<script data-example="src=external.js type=application/ld+json">${IMPORT}\ntx.style({})</script>`
    expect(
        analyzer.analyze('Article.astro', source).diagnostics.map((d) => d.code)
    ).toEqual(['TX1504'])
})

test.each(['', '---\nconst title = "Article"\n---\n'])(
    'Astro guards independently imported client facade bindings: %s',
    (frontmatter) => {
        for (const local of ['tx', 'styler']) {
            const specifier = local === 'tx' ? 'tx' : 'tx as styler'
            const source =
                frontmatter +
                `<div>Article</div>\n<script>\nimport { ${specifier} } from '@tailwind-x/core/entries/main'\nfunction unrelated(${local}) { return ${local}.style({}) }\n${local}.className(null)\n</script>`
            const analysis = analyzer.analyze('Article.astro', source)
            expect(analysis.calls).toEqual([])
            expect(
                analysis.diagnostics.map((d) => [
                    d.code,
                    d.location?.line,
                    d.location?.column,
                ])
            ).toEqual([
                [frontmatter ? 'TX1501' : 'TX1504', frontmatter ? 8 : 5, 1],
            ])
        }
    }
)

test.each(['', '---\nconst title = "Article"\n---\n'])(
    'Astro’s data scripts, unrelated names and shadowed imports are not guarded: %s',
    (frontmatter) => {
        const source =
            frontmatter +
            `<head>${DATA}<script type="importmap">{"imports":{"tx":"tx.style"}}</script></head>
<script>import { tx as styler } from '@tailwind-x/core'
function unrelated(styler) { return styler.style({}) }
</script>
<script>import { tx } from './unrelated.js'
tx.style({})
</script>
<script>window.tx.style({}); tx.style({})</script>
<script>const example = "tx.style({})"; /* tx.style({}) */</script>`
        const analysis = analyzer.analyze('Article.astro', source)
        expect(analysis.diagnostics).toEqual([])
        expect(analysis.owned).toEqual([])
        expect(analysis.projection).toBe(source)
    }
)
