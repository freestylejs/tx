/**
 * The architectural tests of architecture §5 behind I5 and I6, over the workspace's own sources:
 * - I5, one merge: `mergeAssignments` is defined in one module, and the runtime, the static fold and the linker each
 *   reach that module through their imports;
 * - I6, one class fact: keys, cells, flags and class facts are constructed only in `model` (the runtime defines the
 *   flag bits its merge reads); every other package calls model's constructors and only reads flags.
 * Each rule is also run over sources with a planted violation, so a rule that could not fail would fail here.
 */
import { describe, expect, test } from 'vitest'
import {
    ImportGraph,
    packageSources,
    type SourceFile,
    WorkspaceResolver,
} from './support/package_sources.ts'

const sources = packageSources().filter((source) => !source.test)
const resolver = new WorkspaceResolver()

const definesPattern = (name: string) =>
    new RegExp(
        `\\b(?:function\\s*\\*?\\s*|class\\s+|(?:const|let|var)\\s+)${name}\\b`,
        'u'
    )

/** The files that declare `name` as a function, class or binding. */
const definitionsOf = (files: readonly SourceFile[], name: string) =>
    files
        .filter((source) => definesPattern(name).test(source.text))
        .map((source) => source.file)

/** Comments and import/re-export lists removed: what is left is code that uses a name. */
const codeOf = (text: string) =>
    text
        .replace(/\/\*[\s\S]*?\*\//gu, '')
        .replace(/(^|[^:'"`])\/\/.*$/gmu, '$1')
        .replace(
            /\b(?:import|export)\s+(?:type\s+)?\{[^}]*\}\s*from\s*['"][^'"]+['"]/gu,
            ''
        )

// I5 ------------------------------------------------------------------------------------------------------------------

const MERGE_MODULE = 'runtime/src/cells.ts'

/** Who merges: the runtime's merge entry, the static fold, the linker, and the entry compiler over them. */
const MERGERS = [
    'runtime/src/merge.ts',
    'compiler/src/style_builder.ts',
    'compiler/src/site_compiler.ts',
    'compiler/src/module_linker.ts',
    'compiler/src/entry_compiler.ts',
]

function mergeViolations(files: readonly SourceFile[]): string[] {
    const violations: string[] = []
    const definitions = definitionsOf(files, 'mergeAssignments')
    if (definitions.length !== 1 || definitions[0] !== MERGE_MODULE)
        violations.push(
            `mergeAssignments is defined in ${definitions.join(', ') || 'no module'}`
        )
    const graph = new ImportGraph(files, resolver)
    for (const root of MERGERS) {
        if (!files.some((source) => source.file === root))
            violations.push(`${root} is missing`)
        else if (!graph.reachable(root).has(MERGE_MODULE))
            violations.push(`${root} does not reach ${MERGE_MODULE}`)
    }
    return violations
}

// I6 ------------------------------------------------------------------------------------------------------------------

/** Model's constructors of keys, cells, flags and class facts. */
const CONSTRUCTORS = [
    'authoringKey',
    'assignmentKey',
    'keyInputs',
    'deriveClassFact',
    'mergeFacts',
    'declarationCells',
    'classCells',
    'propertyCells',
    'certificationKey',
    'flagsFromOrder',
    'mergeCellKey',
    'ResidualCodec',
]

const FLAG = /\bCLASS_(?:IMPORTANT|NARROWER|NARROWABLE)\b/gu
const FLAG_READ = /&\s*CLASS_(?:IMPORTANT|NARROWER|NARROWABLE)\b/gu
const FACT_LITERAL =
    /\bsatisfies\s+ClassFact\b|\bas\s+ClassFact\b|:\s*ClassFact\s*=\s*\{/u
/** U+001F as a source spells it: an escape, or the character itself (built, so the pattern holds no control character). */
const UNIT_SEPARATOR =
    String.raw`\\u001f|\\x1f|\\u\{1f\}|` + String.fromCodePoint(0x1f)
/** The path-qualified merge key of `mergeCellKey`: a path's JSON, U+001F, the name. */
const MERGE_KEY = new RegExp(
    String.raw`JSON\.stringify\([^\x60]*\)\}(?:${UNIT_SEPARATOR})`,
    'iu'
)

function factViolations(files: readonly SourceFile[]): string[] {
    const violations: string[] = []
    for (const name of CONSTRUCTORS) {
        const definitions = definitionsOf(files, name)
        if (definitions.length !== 1 || !definitions[0]!.startsWith('model/'))
            violations.push(
                `${name} is defined in ${definitions.join(', ') || 'no module'}`
            )
    }
    for (const source of files) {
        if (source.pkg === 'model') continue
        const code = codeOf(source.text)
        if (source.pkg !== 'runtime') {
            const uses = code.match(FLAG)?.length ?? 0
            const reads = code.match(FLAG_READ)?.length ?? 0
            if (uses !== reads)
                violations.push(
                    `${source.file} constructs class flags (${uses - reads} uses that are not reads)`
                )
        }
        if (FACT_LITERAL.test(code))
            violations.push(`${source.file} builds a ClassFact value`)
        if (MERGE_KEY.test(source.text))
            violations.push(`${source.file} spells a merge key`)
    }
    return violations
}

// ---------------------------------------------------------------------------------------------------------------------

const planted = (file: string, text: string, replace = false): SourceFile[] => [
    ...sources.filter((source) => !(replace && source.file === file)),
    { pkg: file.split('/')[0]!, file, test: false, text },
]

describe('one merge (I5, architecture §5)', () => {
    test('mergeAssignments is defined once, and the runtime, the static fold and the linker reach it', () => {
        expect(mergeViolations(sources)).toEqual([])
    })

    test('control: a second definition, or a linker that merges elsewhere, is a violation', () => {
        expect(
            mergeViolations(
                planted(
                    'compiler/src/second_merge.ts',
                    'export function mergeAssignments(rows) { return rows }\n'
                )
            )
        ).toEqual([
            `mergeAssignments is defined in ${MERGE_MODULE}, compiler/src/second_merge.ts`,
        ])
        expect(
            mergeViolations(
                planted(
                    'compiler/src/module_linker.ts',
                    "import { compose } from './second_merge.ts'\nexport { compose }\n",
                    true
                )
            )
        ).toEqual([
            `compiler/src/module_linker.ts does not reach ${MERGE_MODULE}`,
        ])
    })
})

describe('one class fact (I6, architecture §5)', () => {
    test('keys, cells, flags and class facts are constructed only in model; other packages read flags', () => {
        expect(factViolations(sources)).toEqual([])
    })

    test('control: a constructor, flag bits, a ClassFact value and a merge key outside model are violations', () => {
        const file = 'compiler/src/own_facts.ts'
        expect(
            factViolations(
                planted(
                    file,
                    [
                        "import { CLASS_IMPORTANT, CLASS_NARROWER } from '@tailwind-x/runtime/merge'",
                        'export function classCells() { return [] }',
                        'export const flags = CLASS_NARROWER | CLASS_IMPORTANT',
                        'export const fact = { key: null } satisfies ClassFact',
                        'export const key = (path, name) => `${JSON.stringify(path)}\\u001f${name}`',
                        '',
                    ].join('\n')
                )
            )
        ).toEqual([
            'classCells is defined in model/src/keys/cells.ts, compiler/src/own_facts.ts',
            `${file} constructs class flags (2 uses that are not reads)`,
            `${file} builds a ClassFact value`,
            `${file} spells a merge key`,
        ])
    })
})
