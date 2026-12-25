/**
 * The producer's export map (library reference G) over hand-built modules: re-exports followed to their
 * declaration, every import form an edge, other packages' names collected, an opaque `import(x)` widening to every
 * shard, and the nearest shard dependencies.
 */
import { describe, expect, test } from 'vitest'
import type {
    ExportRecord,
    ImportForm,
    ImportRecord,
} from '@tailwind-x/frontend'
import { PackageExportMap } from '../packages/export_map.ts'
import type { PackageModuleSource } from '../packages/package_source.ts'

function module(
    moduleId: string,
    imports: readonly [
        form: ImportForm,
        specifier: string,
        target: string | null,
        names?: readonly string[],
        namespace?: string,
    ][],
    exports: readonly ExportRecord[],
    opaqueImports = false
): PackageModuleSource {
    const records: ImportRecord[] = imports.map(
        ([form, specifier, , names = [], namespace = null]) => ({
            form,
            specifier,
            names: names.map((name) => ({ imported: name, local: name })),
            namespace,
            range: [0, 0],
        })
    )
    return {
        moduleId,
        file: `/abs/${moduleId}`,
        candidates: [],
        assignments: [],
        code: '',
        imports: records,
        exports,
        opaqueImports,
        resolved: new Map(
            imports.map(([, specifier, target]) => [specifier, target])
        ),
        contracts: [],
    }
}

const local = (name: string): ExportRecord => ({
    kind: 'local',
    name,
    local: name,
})
const reexport = (
    name: string,
    importIndex: number,
    imported: string
): ExportRecord => ({
    kind: 'reexport',
    name,
    import: importIndex,
    imported,
})

describe('the export map', () => {
    const modules = [
        module(
            'src/index.ts',
            [
                ['static', './button', 'src/button.ts'],
                ['static', './card', 'src/card.ts'],
                ['static', '@other/icons', null],
                ['static', './all', 'src/all.ts'],
            ],
            [
                reexport('Button', 0, 'Button'),
                reexport('Fancy', 1, 'Card'),
                reexport('Icon', 2, 'Icon'),
                reexport('*', 3, '*'),
            ]
        ),
        module(
            'src/button.ts',
            [['static', 'clsx', null, ['default']]],
            [local('Button')]
        ),
        module(
            'src/card.ts',
            [
                ['static', './button', 'src/button.ts', ['Button']],
                ['dynamic', './panel', 'src/panel.ts'],
                ['side-effect', './card.css', null],
                ['side-effect', '@acme/ui/theme.css', null],
            ],
            [local('Card')]
        ),
        module(
            'src/panel.ts',
            [['require', '@other/motion', null]],
            [local('Panel')]
        ),
        module(
            'src/all.ts',
            [['static', './panel', 'src/panel.ts', ['Panel']]],
            [local('Deep'), reexport('ns', 0, '*')]
        ),
        module('src/loader.ts', [], [local('load')], true),
    ]
    const shards = new Set(['src/button.ts', 'src/card.ts', 'src/panel.ts'])
    const map = new PackageExportMap(modules, shards, '@acme/ui').build()

    test('a name maps to the shards in its declaring module closure; a barrel adds nothing', () => {
        expect(map.exports.Button).toEqual({
            modules: ['src/button.ts'],
            imports: { clsx: ['default'] },
        })
        expect(map.exports.Card).toEqual({
            modules: ['src/button.ts', 'src/card.ts', 'src/panel.ts'],
            imports: { '@other/motion': '*', clsx: ['default'] },
        })
    })

    test('a renamed re-export, a star re-export and a namespace re-export reach their declarations', () => {
        expect(map.exports.Fancy).toEqual(map.exports.Card)
        expect(map.exports.Deep!.modules).toEqual(['src/panel.ts'])
        expect(map.exports.ns!.modules).toEqual(['src/panel.ts'])
    })

    test('a name re-exported from another package maps to no shard and imports that name', () => {
        expect(map.exports.Icon).toEqual({
            modules: [],
            imports: { '@other/icons': ['Icon'] },
        })
    })

    test('an opaque import() widens its names to every shard and the package-wide imports', () => {
        expect(map.exports.load).toEqual({
            modules: [...shards].sort(),
            imports: map.imports,
        })
    })

    test('package-wide imports: every form, the package itself and relative files left out', () => {
        expect(map.imports).toEqual({
            '@other/icons': ['Icon'],
            '@other/motion': '*',
            clsx: ['default'],
        })
    })

    test('a shard depends on the nearest shards it reaches', () => {
        expect(map.dependencies.get('src/card.ts')).toEqual([
            'src/button.ts',
            'src/panel.ts',
        ])
        expect(map.dependencies.get('src/button.ts')).toEqual([])
    })

    test('prototype-named exports and external package specifiers are own data properties', () => {
        const protoKeys = ['__proto__', 'constructor', 'toString'] as const
        const protoModules = [
            module(
                'src/proto.ts',
                [
                    ['static', '__proto__', null, ['a']],
                    ['static', 'constructor', null, ['b']],
                    ['static', 'toString', null, ['c']],
                ],
                [
                    local('__proto__'),
                    local('constructor'),
                    local('toString'),
                    local('Button'),
                ]
            ),
        ]
        const protoMap = new PackageExportMap(
            protoModules,
            new Set(['src/proto.ts']),
            '@acme/ui'
        ).build()

        const expectedImports = Object.fromEntries([
            ['__proto__', ['a']],
            ['constructor', ['b']],
            ['toString', ['c']],
        ])
        for (const key of protoKeys) {
            expect(Object.hasOwn(protoMap.imports, key)).toBe(true)
            expect(Object.hasOwn(protoMap.exports, key)).toBe(true)
            expect(protoMap.exports[key]).toEqual({
                modules: ['src/proto.ts'],
                imports: expectedImports,
            })
        }
        expect(protoMap.exports.Button).toEqual({
            modules: ['src/proto.ts'],
            imports: expectedImports,
        })
    })
})
