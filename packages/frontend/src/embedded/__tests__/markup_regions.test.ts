import { execFileSync } from 'node:child_process'
import { expect, test } from 'vitest'
import { ModuleAnalyzer } from '../../analysis/module_analyzer.ts'

const analyzer = new ModuleAnalyzer({ capacity: 0 })
const esm =
    "import { tx } from '@tailwind-x/core'\nexport const card = tx.style({ padding: 'p-2' })\n"
const script =
    "<script setup>\nimport { tx } from '@tailwind-x/core'\nconst card = tx.style({ padding: 'p-2' })\nconst cls = tx.className(card)\nconst items = [{ className: () => cls }]\n</script>\n"

function vue(markup: string) {
    const compiled = execFileSync(
        process.execPath,
        [
            '-e',
            "const {compileTemplate}=require('vue/compiler-sfc');const r=compileTemplate({source:process.argv[1],filename:'Card.vue',id:'test'});if(r.errors.length)throw Error(String(r.errors));console.log(r.code)",
            markup,
        ],
        { encoding: 'utf8' }
    )
    const source = script + '<template>' + markup + '</template>'
    return { compiled, source, result: analyzer.analyze('Card.vue', source) }
}

function expectGuard(
    source: string,
    result: ReturnType<ModuleAnalyzer['analyze']>,
    at: number
) {
    expect(result.diagnostics.map((d) => d.code)).toEqual(['TX1501'])
    expect(result.diagnostics[0]?.details).toMatchObject({
        range: [at, at + 2],
    })
    expect(source.slice(at, at + 2)).toBe('tx')
}

test.each([
    '{/*\n' + esm + '*/}\n\n',
    '{(() => {\nconst example = 1\nreturn example\n})()}\n\n',
    '<!--\n' + esm + '-->\n\n',
    '<Example title="\n' + esm.replaceAll('"', "'") + '"/>\n\n',
    '<>\n' + esm + '</>\n\n',
    '{/*\n```\n' + esm + '\n` unpaired delimiter\n*/}\n\n',
])('MDX selects ESM outside markup regions: %s', (prose) => {
    const only = analyzer.analyze('Guide.mdx', prose)
    expect(only.diagnostics).toEqual([])
    expect(only.facade).toBeNull()
    expect(only.projection).toBe(prose)
    expect(only.calls).toEqual([])
    const source = prose + esm + '\n# Real\n\n{tx.className(card)}'
    const result = analyzer.analyze('Guide.mdx', source)
    expect(result.facade?.ranges).toEqual([
        [prose.length, prose.length + esm.indexOf('\n')],
    ])
    expect(result.calls.map((call) => source.slice(...call.range))).toEqual([
        "tx.style({ padding: 'p-2' })",
    ])
    expect(result.projection.startsWith(prose)).toBe(true)
    expectGuard(source, result, source.lastIndexOf('tx.className'))
})

test(
    'Vue regex literals, division, escaped templates and nested substitutions follow the expression grammar',
    { timeout: 30_000 },
    () => {
        const clean =
            "<span>{{ /tx.className/.test('sample') }}</span>" +
            "<span>{{ /[}\\/]tx.className/.test('sample') }}</span>" +
            '<span>{{ 12 / 3 / 2 }}</span>' +
            '<div :title="`raw tx.className \\${tx.className(card)} ${`nested tx.className`}`"/>'
        const control = vue(clean)
        expect(control.compiled).not.toContain('_ctx.tx.className')
        expect(control.result.diagnostics).toEqual([])
        const live = vue(clean + '<span>{{ 12 / tx.className(card) }}</span>')
        expect(live.compiled).toContain('_ctx.tx.className')
        expectGuard(
            live.source,
            live.result,
            live.source.lastIndexOf('tx.className')
        )
        const nested = vue(
            clean + '<div :title="`raw ${`nested ${tx.className(card)}`}`"/>'
        )
        expectGuard(
            nested.source,
            nested.result,
            nested.source.lastIndexOf('tx.className')
        )
    }
)

test(
    'Vue iteration aliases are lexical bindings of the element, not its siblings or iterable',
    { timeout: 30_000 },
    () => {
        const markup =
            '<div :title="tx.className()" v-for="tx in items"><span>{{tx.className()}}</span></div>'
        const local = vue(markup)
        expect(local.compiled).not.toContain('_ctx.tx.className')
        expect(local.result.diagnostics).toEqual([])
        const outside = vue(markup + '<div>{{tx.className(card)}}</div>')
        expect(outside.compiled).toContain('_ctx.tx.className')
        expectGuard(
            outside.source,
            outside.result,
            outside.source.lastIndexOf('tx.className')
        )
        const source = vue(
            '<div v-for="({item: tx}, i) in tx.className(card)">{{tx.className()}}</div>'
        )
        expectGuard(
            source.source,
            source.result,
            source.source.indexOf('tx.className(card)', script.length)
        )
        const conditional = vue(
            '<div v-if="tx.className(card)" v-for="tx in items">{{tx.className()}}</div>'
        )
        expect(conditional.compiled).toContain('_ctx.tx.className')
        expectGuard(
            conditional.source,
            conditional.result,
            conditional.source.indexOf('tx.className(card)', script.length)
        )
    }
)

test('MDX selects a complete ESM block without reading literal delimiters as structure', () => {
    const source =
        "export const literal = '{<Example>'\n" +
        esm +
        '\n# Real\n\n{tx.className(card)}'
    const result = analyzer.analyze('Guide.mdx', source)
    expect(result.calls.map((call) => source.slice(...call.range))).toEqual([
        "tx.style({ padding: 'p-2' })",
    ])
    expectGuard(source, result, source.lastIndexOf('tx.className'))
})

function svelte(markup: string) {
    const source = script.replace('<script setup>', '<script>') + markup
    const compiled = execFileSync(
        process.execPath,
        [
            '-e',
            "const {compile}=require('svelte/compiler');console.log(compile(process.argv[1],{filename:'Card.svelte'}).js.code)",
            source,
        ],
        { encoding: 'utf8' }
    )
    return { compiled, source, result: analyzer.analyze('Card.svelte', source) }
}

test(
    'Svelte each bindings are local to the body and key, not the fallback or source',
    { timeout: 30_000 },
    () => {
        const markup =
            '{#each items as tx (tx.className())}<span>{tx.className()}</span>{/each}'
        const local = svelte(markup)
        expect(local.compiled).toContain('className')
        expect(local.result.diagnostics).toEqual([])
        const outside = svelte(
            '{#each items as tx}<span>{tx.className()}</span>{:else}<span>{tx.className(card)}</span>{/each}'
        )
        expectGuard(
            outside.source,
            outside.result,
            outside.source.lastIndexOf('tx.className')
        )
        const source = svelte(
            '{#each tx.className(card) as tx}<span>{tx.className()}</span>{/each}'
        )
        expectGuard(
            source.source,
            source.result,
            source.source.indexOf('tx.className(card)', script.length - 6)
        )
    }
)

test(
    'Svelte await and snippet parameters have separate lexical environments',
    { timeout: 30_000 },
    () => {
        const markup =
            '{#await Promise.resolve(items[0]) then tx}<span>{tx.className()}</span>{:catch tx}<span>{tx.className()}</span>{/await}' +
            '{#snippet cardView(tx)}<span>{tx.className()}</span>{/snippet}{@render cardView(items[0])}'
        const local = svelte(markup)
        expect(local.compiled).toContain('cardView')
        expect(local.result.diagnostics).toEqual([])
        const outside = svelte(markup + '<span>{tx.className(card)}</span>')
        expectGuard(
            outside.source,
            outside.result,
            outside.source.lastIndexOf('tx.className')
        )
    }
)

test(
    'Svelte fragment declarations are visible throughout their fragment and not its siblings',
    { timeout: 30_000 },
    () => {
        const constant = svelte(
            '<Comp><span>{tx.className()}</span>{@const tx = items[0]}</Comp><span>{tx.className(card)}</span>'
        )
        expect(constant.compiled).toContain('className')
        expectGuard(
            constant.source,
            constant.result,
            constant.source.lastIndexOf('tx.className')
        )
        const slot = svelte(
            '<Comp let:item={tx}><span>{tx.className()}</span></Comp><span>{tx.className(card)}</span>'
        )
        expectGuard(
            slot.source,
            slot.result,
            slot.source.lastIndexOf('tx.className')
        )
    }
)

test(
    'Vue slot parameters and expression-local parameters resolve separately from the facade',
    { timeout: 30_000 },
    () => {
        const local = vue(
            '<Comp v-slot="{item: tx}"><span>{{tx.className()}}</span></Comp>' +
                '<span>{{items.map(tx => tx.className())}}</span>'
        )
        expect(local.compiled).not.toContain('_ctx.tx.className')
        expect(local.result.diagnostics).toEqual([])
        const outside = vue(
            '<Comp v-slot="{item: tx}"><span>{{tx.className()}}</span></Comp>' +
                '<span>{{items.map(item => tx.className(card))}}</span>'
        )
        expectGuard(
            outside.source,
            outside.result,
            outside.source.lastIndexOf('tx.className')
        )
    }
)
