/**
 * Embedded frontends (architecture §10.3): Vue, Svelte, Astro and MDX files analyzed as their script regions at file offsets.
 * Per format: the regions, the ranges and owned ranges in the file's coordinates, the projection (the whole file with
 * only TX's ranges blanked), the import site of the runtime, and the diagnostics of unsupported forms.
 */
import { describe, expect, test } from 'vitest'
import { ModuleAnalyzer } from '../../analysis/module_analyzer.ts'
import type { ModuleAnalysis } from '../../analysis/module_analysis.ts'
import { EmbeddedFile, embeddedImportSite } from '../index.ts'

const analyze = (fileName: string, text: string): ModuleAnalysis =>
    new ModuleAnalyzer({ capacity: 0 }).analyze(`/src/${fileName}`, text)

const placed = (analysis: ModuleAnalysis) =>
    analysis.diagnostics.map(
        (diagnostic) =>
            `${diagnostic.code} @${diagnostic.location?.line}:${diagnostic.location?.column}`
    )

/** Outside the owned ranges the projection is the file, byte for byte; inside, only spaces and line breaks. */
function expectProjection(analysis: ModuleAnalysis, text: string): void {
    const projection = analysis.projection
    expect(projection.length).toBe(text.length)
    const expected = [...text]
        .map((character, at) =>
            analysis.owned.some(([start, end]) => start <= at && at < end) &&
            !/[\r\n]/u.test(character)
                ? ' '
                : character
        )
        .join('')
    expect(projection).toBe(expected)
}

const IMPORT = "import { tx } from '@tailwind-x/core'"

const FILES = {
    'Card.vue': `<script lang="ts">
${IMPORT}
export const styles = tx.create({ card: { display: 'flex' } })
</script><script setup lang="ts">
const name = tx.className(styles.card)
</script>
<template>
  <div :class="name" class="text-sm underline">{{ name }}</div>
</template>
`,
    'Card.svelte': `<script module lang="ts">
${IMPORT}
export const styles = tx.create({ card: { display: 'flex' } })
</script>
<script lang="ts">
  const name = tx.className(styles.card)
</script>
<div class={name} class:active={true}><span class="text-sm underline">{name}</span></div>
<style>.x { color: red }</style>
`,
    'Card.astro': `---
${IMPORT}
const styles = tx.create({ card: { display: 'flex' } })
const name = tx.className(styles.card)
---
<div class={name}><span class="text-sm underline">{name}</span></div>
<script>console.log('client')</script>
`,
    'Card.mdx': `${IMPORT}
export const styles = tx.create({ card: { display: 'flex' } })
export const name = tx.className(styles.card)

# A card

<div className={name}><span className="text-sm underline">text</span></div>
`,
} as const

describe.each(Object.entries(FILES))('%s', (fileName, text) => {
    const analysis = analyze(fileName, text)

    test('its script regions are parsed at file offsets', () => {
        expect(placed(analysis)).toEqual([])
        expect(analysis.facade?.specifier).toBe('@tailwind-x/core')
        expect(analysis.calls.map((call) => call.method)).toEqual([
            'create',
            'className',
        ])
        for (const call of analysis.calls)
            expect(text.slice(call.range[0], call.range[1])).toMatch(
                /^tx\.(?:create|className)\(/u
            )
        const owned = analysis.owned.map(([start, end]) =>
            text.slice(start, end)
        )
        expect(owned.some((slice) => slice.includes("display: 'flex'"))).toBe(
            true
        )
    })

    test('the projection is the whole file with only owned ranges blanked: the markup stays for the scan', () => {
        expectProjection(analysis, text)
        expect(analysis.projection).toContain('text-sm underline')
        expect(analysis.projection).not.toContain("display: 'flex'")
    })

    test('the runtime import joins its module code, and the file keeps its shape', () => {
        const statement =
            "import * as __txRuntime from '@tailwind-x/runtime/merge';"
        const site = embeddedImportSite(`/src/${fileName}`, text, statement)!
        const residual =
            text.slice(0, site.offset) + site.text + text.slice(site.offset)
        const again = analyze(fileName, residual)
        expect(placed(again)).toEqual([])
        expect(again.imports.map((record) => record.specifier)).toContain(
            '@tailwind-x/runtime/merge'
        )
        expect(residual).toContain('text-sm underline')
    })
})

test.each(['Card.vue', 'Card.svelte'] as const)(
    'commented-out scripts are not code in %s',
    (fileName) => {
        const archived = `<!--\n<script lang="ts">\n${IMPORT}\nconst archived = tx.style({ padding: 'p-4' })\nconst pick = () => { return tx.className(archived) }\n</script>\n-->\n`
        const text = archived + FILES[fileName]
        const analysis = analyze(fileName, text)
        expect(placed(analysis)).toEqual([])
        expect(analysis.calls.map((call) => call.method)).toEqual([
            'create',
            'className',
        ])
        expect(analysis.projection).toContain(archived)
        expectProjection(analysis, text)
        expect(
            embeddedImportSite(fileName, text, 'import * as R from "r";')!
                .offset
        ).toBeGreaterThan(archived.length)
    }
)

test.each(['Card.vue', 'Card.svelte'] as const)(
    'comment delimiters in active scripts and styles remain content in %s',
    (fileName) => {
        const text =
            '<style>.x::after { content: "<!--"; }</style>\n' +
            FILES[fileName].replace(IMPORT, `${IMPORT}\nconst comment = '<!--'`)
        const analysis = analyze(fileName, text)
        expect(placed(analysis)).toEqual([])
        expect(analysis.calls.map((call) => call.method)).toEqual([
            'create',
            'className',
        ])
        expectProjection(analysis, text)
    }
)

test.each([
    ['A.vue', `<template><code>{{ '<!--' }}</code></template>`],
    ['A.svelte', `<code>{ '<!--' }</code>`],
    ['A.vue', '<template><code title="<!--">text</code></template>'],
    ['A.svelte', '<code title="<!--">text</code>'],
] as const)(
    'markup strings do not hide the active script in %s: %s',
    (fileName, markup) => {
        const text = `${markup}\n<script lang="ts">\n${IMPORT}\nconst s = tx.style({ display: 'flex' })\n</script>\n`
        const analysis = analyze(fileName, text)
        expect(placed(analysis)).toEqual([])
        expect(analysis.calls.map((call) => call.method)).toEqual(['style'])
        expectProjection(analysis, text)
    }
)

test('Svelte attribute strings do not hide markup guards', () => {
    const text = `<script>\n${IMPORT}\nconst s = tx.style({ display: 'flex' })\n</script>\n<code title="<!--">{tx.className(s)}</code>\n`
    expect(
        analyze('A.svelte', text).diagnostics.map(
            (diagnostic) => diagnostic.code
        )
    ).toEqual(['TX1501'])
})

test('Astro frontmatter strings do not hide client-script guards', () => {
    const text = `---\n${IMPORT}\nconst marker = '<!--'\nconst s = tx.style({ display: 'flex' })\n---\n<script>console.log(tx.className(s))</script>\n`
    expect(
        analyze('A.astro', text).diagnostics.map(
            (diagnostic) => diagnostic.code
        )
    ).toEqual(['TX1501'])
})

describe('where the runtime import goes', () => {
    const statement = 'import * as R from "r";'
    const at = (fileName: string, text: string) => {
        const site = embeddedImportSite(fileName, text, statement)!
        return text.slice(0, site.offset) + site.text + text.slice(site.offset)
    }

    test('Vue and Svelte: before the closing tag of the module-level script; a plain module: none', () => {
        expect(at('A.vue', FILES['Card.vue'])).toContain(
            `tx.create({ card: { display: 'flex' } })\n\n${statement}\n</script><script setup`
        )
        expect(at('A.svelte', FILES['Card.svelte'])).toContain(
            `\n${statement}\n</script>\n<script lang="ts">`
        )
        expect(at('A.vue', '<script setup>\nconst a = 1\n</script>')).toBe(
            `<script setup>\nconst a = 1\n\n${statement}\n</script>`
        )
        expect(embeddedImportSite('a.ts', 'x', statement)).toBe(null)
        expect(
            embeddedImportSite('A.vue', '<template></template>', statement)
        ).toBe(null)
    })

    test('Astro: at the end of the frontmatter; MDX: after the ESM block, with a blank line before the Markdown', () => {
        expect(at('A.astro', '---\nconst a = 1\n---\n<p/>')).toBe(
            `---\nconst a = 1\n${statement}\n---\n<p/>`
        )
        expect(at('A.mdx', 'export const a = 1\n\n# T\n')).toBe(
            `export const a = 1\n\n${statement}\n\n# T\n`
        )
        expect(at('A.mdx', 'export const a = 1')).toBe(
            `export const a = 1\n${statement}\n\n`
        )
    })
})

describe('regions', () => {
    test('Vue: <script> and <script setup>, each with its language; the template expressions are guarded', () => {
        const file = EmbeddedFile.of('A.vue', FILES['Card.vue'])!
        expect(
            file.regions.scripts.map((region) => [
                region.label,
                region.language,
                region.moduleLevel,
            ])
        ).toEqual([
            ['script', 'ts', true],
            ['script-setup', 'ts', false],
        ])
        expect(
            file.regions.guards.map((region) =>
                FILES['Card.vue'].slice(region.start, region.end)
            )
        ).toEqual(['name', ' name '])
        expect(file.scripts().map((script) => script.parseName)).toEqual([
            'A.vue.ts',
            'A.vue.ts',
        ])
        for (const script of file.scripts())
            expect(script.source.text.slice(script.region.start)).toBe(
                FILES['Card.vue'].slice(script.region.start, script.region.end)
            )
    })

    test('Svelte: the module and instance scripts; markup braces are guarded, <style> is not', () => {
        const file = EmbeddedFile.of('A.svelte', FILES['Card.svelte'])!
        expect(file.regions.scripts.map((region) => region.label)).toEqual([
            'module-script',
            'instance-script',
        ])
        expect(
            file.regions.guards.map((region) =>
                FILES['Card.svelte'].slice(region.start, region.end)
            )
        ).toEqual(['name', 'true', 'name'])
        expect(
            EmbeddedFile.of('B.svelte', '<script context="module">a</script>')!
                .regions.scripts[0]!.label
        ).toBe('module-script')
    })

    test('Astro: the frontmatter in TypeScript; client <script> bodies and markup braces are guarded', () => {
        const file = EmbeddedFile.of('A.astro', FILES['Card.astro'])!
        expect(
            file.regions.scripts.map((region) => [
                region.label,
                region.language,
            ])
        ).toEqual([['frontmatter', 'ts']])
        expect(
            file.regions.guards.map((region) =>
                FILES['Card.astro'].slice(region.start, region.end)
            )
        ).toEqual(['name', 'name', "console.log('client')"])
    })

    test('MDX: the ESM block (a multi-line import included) in TSX; code spans and fences are not expressions', () => {
        const text =
            "import {\n  tx,\n} from '@tailwind-x/core'\n\n# T {a}\n\n`{b}` and\n\n```js\n{c}\n```\n"
        const file = EmbeddedFile.of('A.mdx', text)!
        expect(
            file.regions.scripts.map((region) =>
                text.slice(region.start, region.end)
            )
        ).toEqual(["import {\n  tx,\n} from '@tailwind-x/core'\n\n"])
        expect(file.regions.scripts[0]!.language).toBe('tsx')
        expect(
            file.regions.guards.map((region) =>
                text.slice(region.start, region.end)
            )
        ).toEqual(['a'])
    })
})

describe('diagnostics', () => {
    test('TX1501: a tx use in a template or markup expression, at its place in the file', () => {
        const vue = `<script setup lang="ts">\n${IMPORT}\nconst s = tx.create({ a: { display: 'flex' } })\n</script>\n<template>\n  <div :class="tx.className(s.a)">{{ tx?.className(s.a) }}</div>\n</template>\n`
        expect(placed(analyze('A.vue', vue))).toEqual([
            'TX1501 @6:16',
            'TX1501 @6:38',
        ])
        const svelte = `<script>\n${IMPORT}\n</script>\n<p class={tx.className(s)}>{'tx.className'}</p>\n<style>p { a: {tx.b} }</style>\n`
        expect(placed(analyze('A.svelte', svelte))).toEqual(['TX1501 @4:11'])
        const astro = `---\n${IMPORT}\n---\n<script>tx.style({})</script>\n`
        expect(placed(analyze('A.astro', astro))).toEqual(['TX1501 @4:9'])
        const mdx = `${IMPORT}\n\n# T\n\n<p className={tx.className(s)} />\n\n\`{tx.a}\`\n\n\`\`\`\n{tx.b}\n\`\`\`\n`
        expect(placed(analyze('A.mdx', mdx))).toEqual(['TX1501 @5:15'])
        const [diagnostic] = analyze('A.vue', vue).diagnostics
        expect(diagnostic!.message).toBe(
            'tx is used outside the <script> of A.vue: TX compiles and blanks only the <script>'
        )
    })

    test('TX1504: tx with no script region, <script src>, a lang TX does not parse, an open frontmatter', () => {
        expect(
            placed(analyze('A.vue', '<template>{{ tx.style({}) }}</template>'))
        ).toEqual(['TX1504 @1:14'])
        expect(
            placed(analyze('A.svelte', '<div>{tx.style({})}</div>'))
        ).toEqual(['TX1504 @1:7'])
        expect(placed(analyze('A.mdx', '<div>{tx.style({})}</div>\n'))).toEqual(
            ['TX1504 @1:7']
        )
        expect(
            placed(analyze('A.vue', '<script src="./a.ts"></script>'))
        ).toEqual(['TX1504 @1:1'])
        expect(
            placed(analyze('A.vue', '<script lang="coffee">a</script>'))
        ).toEqual(['TX1504 @1:1'])
        expect(placed(analyze('A.astro', '---\nconst a = 1\n<p/>'))).toEqual([
            'TX1504 @1:1',
        ])
        const names = analyze(
            'A.vue',
            '<template>{{ tx.style({}) }}</template>'
        ).diagnostics[0]!.message
        expect(names).toBe(
            'tx is used in a file with no <script>: TX compiles only code in a <script>'
        )
    })

    test('a syntax error in a script region is TX1504 at its line in the file', () => {
        expect(
            placed(
                analyze(
                    'A.vue',
                    '<template/>\n<script setup>\nconst = 1\n</script>\n'
                )
            )[0]
        ).toMatch(/^TX1504 @3:/u)
    })

    test('a tx binding renamed on import is the one guarded; a property named tx is not a use', () => {
        const vue = `<script setup>\nimport { tx as t } from '@tailwind-x/core'\n</script>\n<template>{{ t.className(a) }} {{ a.tx.b }} {{ tx.c }}</template>\n`
        expect(placed(analyze('A.vue', vue))).toEqual(['TX1501 @4:14'])
    })
})
