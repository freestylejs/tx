import assert from 'node:assert/strict'
import type { ModuleAnalysis } from '@tailwind-x/frontend'
import { EMPTY_THEME_PROJECTION } from '@tailwind-x/model'
import { className, compose, props } from '@tailwind-x/runtime/merge'
import { describe, test } from 'vitest'
import {
    applyEdits,
    EntryCompiler,
    type EntryProgram,
    RUNTIME_MODULES,
    writtenCandidates,
} from '../index.ts'
import {
    CLASS_NARROWABLE,
    CLASS_NARROWER,
    ModuleWriter,
    STATE,
    TableFacts,
} from './support/program.ts'
import { compileSources } from './support/sources.ts'

const FACTS = {
    'p-4': {
        key: 'padding',
        cells: ['paddingBottom', 'paddingLeft', 'paddingRight', 'paddingTop'],
    },
    'pt-2': { key: 'padding', cells: ['paddingTop'] },
    'size-4': {
        key: 'width',
        cells: ['height', 'width'],
        flags: CLASS_NARROWABLE,
    },
    'h-2': { key: 'height', cells: ['height'], flags: CLASS_NARROWER },
    'w-8': { key: 'width', cells: ['width'] },
    'bg-red-600': { key: 'backgroundColor', cells: ['backgroundColor'] },
    'bg-red-700': { key: 'backgroundColor', cells: ['backgroundColor'] },
    'placeholder-gray-400': {
        key: 'color',
        cells: ['color'],
        target: '&::placeholder',
    },
    'text-gray-500': { key: 'color', cells: ['color'] },
    'space-x-4': {
        key: 'margin',
        cells: ['marginInlineStart@0'],
        target: ':where(& > :not(:last-child))',
    },
    'm-2': { key: 'margin', cells: ['marginTop'] },
    group: { key: 'marker', cells: [] },
    '[--card-gap:12px]': { key: 'utilities', cells: ['--card-gap'] },
    flex: { key: 'display', cells: ['display'] },
} as const

function compile(
    modules: Readonly<Record<string, ModuleWriter>>,
    links: Readonly<
        Record<string, Readonly<Record<string, string | null>>>
    > = {}
): { program: EntryProgram; facts: TableFacts } {
    const facts = new TableFacts(FACTS)
    const analyses = new Map<string, ModuleAnalysis>(
        Object.entries(modules).map(([path, writer]) => [
            path,
            writer.analysis(),
        ])
    )
    const linked = new Map(
        Object.entries(links).map(([path, map]) => [
            path,
            new Map(Object.entries(map)),
        ])
    )
    // The session's pre-pass asks the host for every written candidate before compiling.
    for (const candidate of writtenCandidates({
        modules: analyses,
        links: linked,
        state: STATE,
        theme: EMPTY_THEME_PROJECTION,
    }).candidates)
        facts.fact(candidate)
    const program = new EntryCompiler({
        entry: 'app',
        modules: analyses,
        links: linked,
        facts,
        state: STATE,
        namespace: 'app',
        theme: EMPTY_THEME_PROJECTION,
        scope: 'app',
        root: '/project',
    }).compile()
    return { program, facts }
}

/** The text one module compiles to. */
function output(
    program: EntryProgram,
    path: string,
    writer: ModuleWriter
): string {
    const file = program.files.get(path)!
    return applyEdits(writer.source, file.edits, file.runtime)
}

const codes = (program: EntryProgram) =>
    program.diagnostics.map((diagnostic) => diagnostic.code)

/** One module: `const s = tx.style(<spec>)` and `export const out = tx.className(s)`. */
function classNameOf(spec: Parameters<ModuleWriter['style']>[0]): {
    text: string
    program: EntryProgram
} {
    const writer = new ModuleWriter(
        "import { tx } from '@tailwind-x/core'\nconst s = tx.style(SPEC)\nexport const out = tx.className(s)\n"
    )
    writer.styleCall('s', spec, 'tx.style(SPEC)')
    writer.useCall('className', [writer.local('s')], 'tx.className(s)')
    const { program } = compile({ 'm.ts': writer })
    const text = output(program, 'm.ts', writer)
    const match = /out = (".*")/u.exec(text)
    return { text: match ? (JSON.parse(match[1]!) as string) : '', program }
}

describe('a style object merges in write order through the runtime merge (keys-and-merging §4.1, §4.6)', () => {
    test('a narrower class of another key keeps both; the reverse removes the earlier (TX1212 info)', () => {
        assert.equal(
            classNameOf({ width: 'size-4', height: 'h-2' }).text,
            'size-4 h-2'
        )
        const reverse = classNameOf({ height: 'h-2', width: 'size-4' })
        assert.equal(reverse.text, 'size-4')
        assert.deepEqual(codes(reverse.program), ['TX1212'])
        assert.match(
            reverse.program.diagnostics[0]!.message,
            /"width" replaces it/u
        )
    })

    test('the same key: the later write replaces the whole key; an array keeps both', () => {
        const writer = new ModuleWriter(
            "import { tx } from '@tailwind-x/core'\nconst a = tx.style(A)\nconst b = tx.style(B)\nconst c = tx.style(C)\nexport const x = tx.className(a, b)\nexport const y = tx.className(c)\n"
        )
        writer.styleCall('a', { padding: 'p-4' }, 'tx.style(A)')
        writer.styleCall('b', { padding: 'pt-2' }, 'tx.style(B)')
        writer.styleCall('c', { padding: ['p-4', 'pt-2'] }, 'tx.style(C)')
        writer.useCall(
            'className',
            [writer.local('a'), writer.local('b')],
            'tx.className(a, b)'
        )
        writer.useCall('className', [writer.local('c')], 'tx.className(c)')
        const { program } = compile({ 'm.ts': writer })
        const text = output(program, 'm.ts', writer)
        assert.match(text, /x = "pt-2"/u)
        assert.match(text, /y = "p-4 pt-2"/u)
        assert.deepEqual(program.candidates, ['p-4', 'pt-2'])
    })

    test('$variant nesting and a variant prefix in the value are the same path and key', () => {
        const nested = classNameOf({
            backgroundColor: 'bg-red-600',
            $hover: { backgroundColor: 'bg-red-700' },
        })
        const prefixed = classNameOf({
            backgroundColor: ['bg-red-600', 'hover:bg-red-700'],
        })
        assert.equal(nested.text, 'bg-red-600 hover:bg-red-700')
        assert.equal(prefixed.text, nested.text)
        const deep = classNameOf({
            $md: { backgroundColor: 'hover:bg-red-700' },
        })
        assert.equal(deep.text, 'md:hover:bg-red-700')
    })

    test('a $camelCase key stands for its Tailwind segment: $focusVisible is focus-visible', () => {
        const aliased = classNameOf({
            backgroundColor: 'bg-red-600',
            $focusVisible: { backgroundColor: 'bg-red-700' },
        })
        assert.equal(aliased.text, 'bg-red-600 focus-visible:bg-red-700')
        assert.deepEqual(codes(aliased.program), [])
        assert.deepEqual(
            codes(classNameOf({ $focusVisble: { padding: 'p-4' } }).program),
            ['TX1101']
        )
    })

    test('a target a variant names shares its path: placeholder-gray-400 meets $placeholder; space-x-4 never meets m-2', () => {
        assert.equal(
            classNameOf({
                color: 'placeholder-gray-400',
                $placeholder: { color: 'text-gray-500' },
            }).text,
            'placeholder:text-gray-500'
        )
        // One bundle, two targets: two assignments that never replace each other.
        assert.equal(
            classNameOf({ margin: ['space-x-4', 'm-2'] }).text,
            'space-x-4 m-2'
        )
    })

    test('markers append; utilities classes each keep their own cells', () => {
        assert.equal(
            classNameOf({ utilities: ['group', '[--card-gap:12px]'] }).text,
            'group [--card-gap:12px]'
        )
    })
})

describe('diagnostics (keys-and-merging §7, reference)', () => {
    const cases: readonly [
        string,
        Parameters<ModuleWriter['style']>[0],
        string,
    ][] = [
        ['a name that is not a key', { paddingTop: 'pt-2' }, 'TX1209'],
        ['a class under the wrong key', { margin: 'pt-2' }, 'TX1203'],
        ['a key class under utilities', { utilities: 'p-4' }, 'TX1204'],
        ['an unknown variant', { $hovr: { padding: 'p-4' } }, 'TX1101'],
        [
            'a marker under a variant',
            { $hover: { utilities: 'group' } },
            'TX1205',
        ],
        ['several classes in one string', { padding: 'p-4 pt-2' }, 'TX1201'],
        ['a class Tailwind does not know', { padding: 'p-nope' }, 'TX1201'],
    ]
    test.each(cases)('%s', (_name, spec, code) => {
        assert.deepEqual(codes(classNameOf(spec).program), [code])
    })

    test('TX1209 names the key that holds a directional property; a name of no CSS property names none', () => {
        const messages = (spec: Parameters<ModuleWriter['style']>[0]) =>
            classNameOf(spec).program.diagnostics.map(
                (diagnostic) => diagnostic.message
            )
        assert.deepEqual(messages({ paddingTop: 'pt-2' }), [
            '"paddingTop" is not a key: write its classes under padding, and the class keeps the direction.',
        ])
        assert.deepEqual(messages({ top: 'top-0' }), [
            '"top" is not a key: write its classes under inset, and the class keeps the direction.',
        ])
        assert.deepEqual(messages({ marginX: 'mx-4' }), [
            '"marginX" is not a key: write each class under the CSS property it sets.',
        ])
    })

    test('diagnostics are located in the source', () => {
        const { program } = classNameOf({ paddingTop: 'pt-2' })
        assert.deepEqual(program.diagnostics[0]!.location, {
            file: 'm.ts',
            line: 2,
            column: 11,
        })
    })
})

describe('linking across modules', () => {
    test('an imported handle folds where it is used; a whole tx.create result is TX1504', () => {
        const a = new ModuleWriter(
            "import { tx } from '@tailwind-x/core'\nexport const s = tx.create(S)\n"
        )
        a.createCall(
            's',
            { root: { padding: 'p-4' }, title: { padding: 'pt-2' } },
            'tx.create(S)'
        )
        a.export('s')
        const b = new ModuleWriter(
            "import { tx } from '@tailwind-x/core'\nimport { s } from './a'\nexport const x = tx.className(s.root)\nexport const y = tx.className(s)\n"
        )
        const index = b.import('./a', { s: 's' })
        b.importedBinding('s', index, 's')
        b.useCall(
            'className',
            [b.member(b.local('s'), 'root')],
            'tx.className(s.root)'
        )
        b.useCall('className', [b.local('s')], 'tx.className(s)')
        const { program } = compile(
            { 'a.ts': a, 'b.ts': b },
            { 'b.ts': { './a': 'a.ts' } }
        )
        assert.match(output(program, 'b.ts', b), /x = "p-4"/u)
        assert.deepEqual(codes(program), ['TX1504'])
    })

    test('a module carries the classes of every style it folds or writes: a package ships them with it', () => {
        const compiled = compileSources(
            {
                'cases.ts':
                    "import { tx } from '@tailwind-x/core'\nexport const cases = tx.create({ box: { padding: 'p-4', backgroundColor: ['bg-red-600', 'hover:bg-red-700'] } })\n",
                'view.ts':
                    "import { tx } from '@tailwind-x/core'\nimport { cases } from './cases.ts'\nexport const view = tx.props(cases.box)\n",
                'plain.ts': 'export const plain = 1\n',
            },
            FACTS
        )
        assert.deepEqual(compiled.codes, [])
        const view = compiled.program.files.get('view.ts')!
        assert.match(compiled.out('view.ts'), /p-4/u)
        assert.doesNotMatch(compiled.out('view.ts'), /cases\.box/u)
        assert.deepEqual(view.classes, [
            'bg-red-600',
            'hover:bg-red-700',
            'p-4',
        ])
        // The bare key of each class's fact: a variant path never reaches a shard's key (TX1605 compares bare keys).
        assert.deepEqual(view.assignments, [
            ['backgroundColor', 'bg-red-600'],
            ['backgroundColor', 'hover:bg-red-700'],
            ['padding', 'p-4'],
        ])
        assert.deepEqual(compiled.program.files.get('cases.ts')!.classes, [
            'bg-red-600',
            'hover:bg-red-700',
            'p-4',
        ])
        assert.deepEqual(compiled.program.files.get('plain.ts')!.classes, [])
    })

    test('a cyclic static dependency is TX1005', () => {
        const a = new ModuleWriter(
            "import { tx } from '@tailwind-x/core'\nimport { y } from './b'\nexport const x = y\nexport const out = tx.className(x)\n"
        )
        a.importedBinding('x', a.import('./b', { y: 'y' }), 'y')
        a.export('x')
        a.useCall('className', [a.local('x')], 'tx.className(x)')
        const b = new ModuleWriter(
            "import { x } from './a'\nexport const y = x\n"
        )
        b.importedBinding('y', b.import('./a', { x: 'x' }), 'x')
        b.export('y')
        const { program } = compile(
            { 'a.ts': a, 'b.ts': b },
            { 'a.ts': { './b': 'b.ts' }, 'b.ts': { './a': 'a.ts' } }
        )
        assert.deepEqual(codes(program), ['TX1005'])
    })
})

describe('residual (architecture §12)', () => {
    test.each([
        ['const read = t.style', 'TX1006', 14],
        ['const stored = t', 'TX1006', 16],
        ['register(t)', 'TX1006', 10],
        ['export { t }', 'TX1006', 10],
        ['const helper = t.css.raw', 'TX1006', 16],
        ['const computed = t.css["raw"]', 'TX1004', 18],
    ])(
        'a rejected facade reference has only its analysis diagnostic: %s',
        (body, expectedCode, column) => {
            const source = `import { tx as t } from '@tailwind-x/core'\n${body}\n`
            const compiled = compileSources({ 'm.ts': source }, FACTS)
            assert.deepEqual(
                compiled.program.diagnostics.map(({ code, location }) => ({
                    code,
                    location,
                })),
                [
                    {
                        code: expectedCode,
                        location: { file: 'm.ts', line: 2, column },
                    },
                ]
            )
        }
    )

    test.each([
        ['t.style({})', 'TX1003'],
        ['t.css.raw("p-4")', 'TX1003'],
    ])(
        'a rejected call surviving a copied expression is diagnosed once: %s',
        (expression, expectedCode) => {
            const source = `import { tx as t } from '@tailwind-x/core'\nconst base = t.style({ padding: 'p-4' })\nexport const show = () => t.className(Boolean(${expression}) && base)\n`
            const compiled = compileSources({ 'm.ts': source }, FACTS)
            assert.deepEqual(
                compiled.program.diagnostics.map(({ code, location }) => [
                    code,
                    location?.line,
                    location?.column,
                ]),
                [[expectedCode, 3, 47]]
            )
        }
    )

    test('a rejection doesn’t conceal another unlowered owned operation in a copied expression', () => {
        const source = `import { tx as t } from '@tailwind-x/core'
const base = t.style({ padding: 'p-4' })
export const show = () => t.className(Boolean(t.style) && Boolean(t.token()) && base)
`
        const compiled = compileSources({ 'm.ts': source }, FACTS)
        assert.deepEqual(
            compiled.program.diagnostics.map(({ code, location }) => [
                code,
                location?.line,
                location?.column,
            ]),
            [
                ['TX1006', 3, 47],
                ['TX1003', 3, 67],
            ]
        )
    })

    test.each(['compose', 'className', 'props'] as const)(
        'a guarded choice keeps its grouping in the emitted %s call',
        (method) => {
            const source = `import { tx } from '@tailwind-x/core'
const red = tx.style({ backgroundColor: 'bg-red-600' })
const blue = tx.style({ backgroundColor: 'bg-red-700' })
export function select(on, alternate) {
    return tx.${method}(on && (alternate ? red : blue))
}
`
            const compiled = compileSources({ 'm.ts': source }, FACTS)
            assert.deepEqual(compiled.codes, [])
            const file = compiled.program.files.get('m.ts')!
            assert.deepEqual(file.runtime, ['merge'])
            const text = applyEdits(source, file.edits, []).replace(
                'export function select',
                'function select'
            )
            const runtime = { compose, className, props }
            // oxlint-disable-next-line no-new-func -- execute the actual residual with the real merge injected.
            const evaluate = new Function(
                '__txRuntime',
                `${text}\nreturn { red, blue, select }`
            ) as (merge: typeof runtime) => {
                red: ReturnType<typeof compose>
                blue: ReturnType<typeof compose>
                select(on: boolean, alternate: boolean): unknown
            }
            const emitted = evaluate(runtime)
            for (const on of [false, true])
                for (const alternate of [false, true])
                    assert.deepEqual(
                        emitted.select(on, alternate),
                        runtime[method](
                            on && (alternate ? emitted.red : emitted.blue)
                        )
                    )
        }
    )

    const source = [
        "import { tx } from '@tailwind-x/core'",
        'const base = tx.style(BASE)',
        'const on = tx.style(ON)',
        'export const Button = (active) => tx.compose(base, active && on)',
        'export const fixed = tx.className(base)',
        '',
    ].join('\n')
    const compileResidual = () => {
        const writer = new ModuleWriter(source)
        writer.styleCall('base', { padding: 'p-4' }, 'tx.style(BASE)')
        writer.styleCall('on', { padding: 'pt-2' }, 'tx.style(ON)')
        writer.useCall(
            'compose',
            [writer.local('base'), writer.when('active', writer.local('on'))],
            'tx.compose(base, active && on)'
        )
        writer.useCall(
            'className',
            [writer.local('base')],
            'tx.className(base)'
        )
        return { writer, ...compile({ 'm.ts': writer }) }
    }

    test('a dynamic compose calls only the runtime merge; the facade import is gone', () => {
        const { writer, program } = compileResidual()
        const text = output(program, 'm.ts', writer)
        assert.ok(!text.includes("from '@tailwind-x/core'"))
        assert.ok(
            text.includes(
                `from ${JSON.stringify(RUNTIME_MODULES.merge.module)}`
            )
        )
        assert.match(
            text,
            /__txRuntime\.compose\(\{"__txStyle":1,.*\}, \(active\) && \{"__txStyle":1,/u
        )
        assert.match(text, /fixed = "p-4"/u)
    })

    test('a module whose sites all fold imports no runtime', () => {
        const { program: folded } = classNameOf({ padding: 'p-4' })
        assert.deepEqual(folded.files.get('m.ts')!.runtime, [])
    })

    test('the static fold equals the runtime over the same handles, for every choice', () => {
        const { writer, program: compiled } = compileResidual()
        const text = output(compiled, 'm.ts', writer)
        const handles = [
            ...text.matchAll(/\{"__txStyle":1,"bundles":.*?\]\]\]\}/gu),
        ].map((match) => JSON.parse(match[0]))
        const [base, on] = [handles[0], handles[1]]
        for (const active of [true, false]) {
            const runtime = compose(base, active && on)
            const folded = compose(...(active ? [base, on] : [base]))
            assert.deepEqual(runtime, folded)
            assert.equal(className(runtime), active ? 'pt-2' : 'p-4')
        }
    })

    test('compiling twice gives the same bytes; the pre-pass asks exactly what the compiler reads', () => {
        const first = compileResidual()
        const second = compileResidual()
        assert.equal(
            output(first.program, 'm.ts', first.writer),
            output(second.program, 'm.ts', second.writer)
        )
        assert.deepEqual([...first.facts.asked].sort(), ['p-4', 'pt-2'])
    })
})
