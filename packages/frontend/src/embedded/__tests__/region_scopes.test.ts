import { execFileSync } from 'node:child_process'
import { expect, test } from 'vitest'
import { ModuleAnalyzer } from '../../analysis/module_analyzer.ts'

const analyzer = new ModuleAnalyzer({ capacity: 0 })
const imported = "import { tx } from '@tailwind-x/core'"
const declarations = `${imported}\nconst button = tx.style({ padding: 'p-2' })\nconst label = tx.className(button)\nexport const outer = () => label`

function component(
    format: 'vue' | 'svelte',
    module: string,
    instance: string,
    markup: string
): string {
    return format === 'vue'
        ? `<script lang="ts">\n${module}\n</script>\n<script setup lang="ts">\n${instance}\n</script>\n<template>${markup}</template>`
        : `<script module lang="ts">\n${module}\n</script>\n<script lang="ts">\n${instance}\n</script>\n${markup}`
}

function framework(format: 'vue' | 'svelte', source: string): string {
    return execFileSync(
        process.execPath,
        [
            '-e',
            format === 'vue'
                ? `const { parse, compileScript, compileTemplate } = require('vue/compiler-sfc'); const {descriptor, errors} = parse(process.argv[1]); if (errors.length) throw Error(String(errors)); const script = compileScript(descriptor, {id:'test'}); const template = compileTemplate({source:descriptor.template.content, filename:'Card.vue', id:'test'}); if (template.errors.length) throw Error(String(template.errors)); console.log(script.content, template.code)`
                : `const { compile } = require('svelte/compiler'); console.log(compile(process.argv[1], {filename:'Card.svelte'}).js.code)`,
            source,
        ],
        { encoding: 'utf8' }
    )
}

for (const format of ['vue', 'svelte'] as const) {
    test(`${format} compiler accepts separate script scopes and TX preserves module visibility`, () => {
        const source = component(
            format,
            declarations,
            'const label = "inner"\nconst shown = tx.className(button)',
            format === 'vue'
                ? '<span>{{ label }} {{ shown }}</span>'
                : '<span>{label} {shown}</span>'
        )
        expect(framework(format, source)).toContain('inner')
        const result = analyzer.analyze(`Card.${format}`, source)
        expect(result.diagnostics).toEqual([])
        expect(result.calls.map((call) => call.method)).toEqual([
            'style',
            'className',
            'className',
        ])
        const call = result.calls[2]
        if (call?.method !== 'className') throw Error('missing instance call')
        expect(call.args[0]).toMatchObject({ kind: 'local', name: 'button' })
        expect(source.slice(...call.range)).toBe('tx.className(button)')
    })

    test(`${format} resolves identical style names to the correct region`, () => {
        const source = component(
            format,
            `${imported}\nexport const button = tx.style({ padding: 'p-2' })\nexport const outer = tx.className(button)`,
            `const button = tx.style({ padding: 'p-4' })\nconst inner = tx.className(button)`,
            format === 'vue'
                ? '<span>{{ inner }} {{ outer }}</span>'
                : '<span>{inner} {outer}</span>'
        )
        expect(framework(format, source)).toContain('inner')
        const result = analyzer.analyze(`Card.${format}`, source)
        expect(result.diagnostics).toEqual([])
        const [outer, inner] = result.calls.flatMap((call) =>
            call.method === 'className' ? [call.args[0]] : []
        )
        expect(outer).toMatchObject({ kind: 'local', name: 'button' })
        expect(inner).toMatchObject({ kind: 'local', name: 'instance:button' })
        expect(
            result.bindings
                .filter((binding) => binding.name.endsWith('button'))
                .map((binding) => binding.name)
        ).toEqual(['button', 'instance:button'])
    })

    test(`${format} instance shadow of the facade is not a TX binding`, () => {
        // Svelte hoists imports and rejects a component-level declaration of the same name;
        // a function parameter is a legal lexical shadow in both formats.
        const source =
            format === 'vue'
                ? component(
                      format,
                      declarations,
                      'const tx = { className: () => "local" }\nconst shown = tx.className()',
                      '<span>{{ tx.className() }} {{ shown }}</span>'
                  )
                : component(
                      format,
                      declarations,
                      'const show = (tx: {className: () => string}) => tx.className()\nconst shown = show({className: () => "local"})',
                      '<span>{shown}</span>'
                  )
        expect(framework(format, source)).toContain('local')
        const result = analyzer.analyze(`Card.${format}`, source)
        expect(result.diagnostics).toEqual([])
        expect(result.calls.map((call) => call.method)).toEqual([
            'style',
            'className',
        ])
    })

    test(`${format} reports a true duplicate declaration in a single script`, () => {
        const source = component(
            format,
            declarations,
            'const label = 1\nconst label = 2',
            '<span/>'
        )
        expect(
            analyzer
                .analyze(`Card.${format}`, source)
                .diagnostics.map((d) => d.code)
        ).toContain('TX1504')
    })
}

test.each(['```', '~~~'])(
    'MDX classifies %s examples before choosing ESM and guarding markup',
    (fence) => {
        const sample = `# Guide\n\n${fence}tsx\n${imported}\nconst bad = tx.style({ padding: unknownValue() })\n${fence}\n\n`
        const only = analyzer.analyze('Guide.mdx', sample)
        expect(only.diagnostics).toEqual([])
        expect(only.facade).toBeNull()
        expect(only.projection).toBe(sample)
        const source =
            sample +
            `${imported}\nexport const card = tx.style({ padding: 'p-2' })\n\n\`{tx.className(card)}\`\n\n<div className={tx.className(card)}/>\n`
        const result = analyzer.analyze('Guide.mdx', source)
        expect(result.calls.map((call) => call.method)).toEqual(['style'])
        expect(result.projection.startsWith(sample)).toBe(true)
        expect(result.diagnostics.map((d) => d.code)).toEqual(['TX1501'])
        expect(result.diagnostics[0]?.details).toMatchObject({
            range: [
                source.lastIndexOf('tx.className'),
                source.lastIndexOf('tx.className') + 2,
            ],
        })
    }
)

test('MDX excludes multiline inline code before selecting an ESM block', () => {
    const prose = `Use \`\`\n${imported}\nexport const example = tx.style({display: 'grid'})\n\`\` as an example.\n\n`
    const source =
        prose +
        `${imported}\nexport const live = tx.style({display: 'flex'})\n\n{tx.className(live)}`
    const example = analyzer.analyze('Guide.mdx', prose)
    expect(example.projection).toBe(prose)
    expect(example.calls).toEqual([])
    const result = analyzer.analyze('Guide.mdx', source)
    expect(result.projection.startsWith(prose)).toBe(true)
    expect(result.calls.map((call) => call.method)).toEqual(['style'])
    expect(result.diagnostics.map((d) => d.code)).toEqual(['TX1501'])
})

test('Vue template compiler distinguishes comments, literal segments and real substitutions', () => {
    const clean =
        '<!-- <div :class="tx.className(button)"/> {{ tx.className(button) }} -->' +
        '<div :title="`Use tx.className(button) \\${tx.className(button)}`" :class="label"/>' +
        '<div title=\' :class="tx.className(button)" \'>ordinary text</div>' +
        '<div v-pre :class="tx.className(button)">{{ tx.className(button) }}</div>'
    const source = component('vue', declarations, 'const value = 1', clean)
    expect(framework('vue', source)).not.toContain('_ctx.tx.className')
    expect(analyzer.analyze('Card.vue', source).diagnostics).toEqual([])
    const live = component(
        'vue',
        declarations,
        'const value = 1',
        clean + '<div :title="`literal ${`nested ${tx.className(button)}`}`"/>'
    )
    expect(framework('vue', live)).toContain('_ctx.tx.className')
    const result = analyzer.analyze('Card.vue', live)
    expect(result.diagnostics.map((d) => d.code)).toEqual(['TX1501'])
    expect(result.diagnostics[0]?.details).toMatchObject({
        range: [
            live.lastIndexOf('tx.className'),
            live.lastIndexOf('tx.className') + 2,
        ],
    })
})
