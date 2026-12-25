/**
 * Which shards an entry selects of its linked packages (library reference G), one case per row, on analyzed
 * sources and two hand-made package indexes: `@acme/ui` (a standalone module, a module with a dependency, a name that
 * imports another package) and `@acme/kit` (whose name imports `@acme/ui` back, a cycle). A package that selects
 * nothing is TX1610. The session's live test proves the same rows by the shard files it reads.
 */
import assert from 'node:assert/strict'
import { analyzeModule, type ModuleAnalysis } from '@tailwind-x/frontend'
import type { PackageIndex } from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { type LinkedPackage, PackageSelection } from '../index.ts'

const module = (dependencies: readonly string[] = []) => ({
    file: 'm.txm',
    digest: 'sha256:0',
    dependencies: [...dependencies],
    sidecars: [],
})

/** A trusted package with `index` (the rest of what the session loads does not take part in selection). */
const linked = (
    name: string,
    index: Pick<PackageIndex, 'modules' | 'exports' | 'imports'>
): LinkedPackage =>
    ({
        specifier: name,
        name,
        version: '1.0.0',
        root: `/app/node_modules/${name}`,
        directory: `/app/node_modules/${name}/dist/tx`,
        indexFile: `/app/node_modules/${name}/dist/tx/app.txm`,
        index: { package: name, version: '1.0.0', ...index },
        files: [],
    }) as unknown as LinkedPackage

const UI = linked('@acme/ui', {
    modules: {
        'src/badge.ts': module(),
        'src/cases.ts': module(),
        'src/design.ts': module(),
        'src/view.ts': module(['src/cases.ts']),
    },
    exports: {
        badgeClass: { modules: ['src/badge.ts'], imports: {} },
        view: { modules: ['src/view.ts'], imports: {} },
        kitUser: {
            modules: ['src/view.ts'],
            imports: { '@acme/kit': ['kitClass'] },
        },
    },
    imports: {},
})

const KIT = linked('@acme/kit', {
    modules: { 'src/kit.ts': module(), 'src/other.ts': module() },
    exports: {
        kitClass: {
            modules: ['src/kit.ts'],
            imports: { '@acme/ui': ['badgeClass'] },
        },
        other: { modules: ['src/other.ts'], imports: {} },
    },
    imports: { '@acme/ui': ['badgeClass'] },
})

const ALL_UI = ['src/badge.ts', 'src/cases.ts', 'src/design.ts', 'src/view.ts']

/** What `source` (the entry's one module, `app.ts`) selects, by package, and the diagnostics' codes. */
function select(
    source: string,
    options: {
        readonly others?: Readonly<Record<string, string>>
        readonly resolved?: Readonly<Record<string, string>>
    } = {}
) {
    const modules = new Map<string, ModuleAnalysis>([
        ['/app/src/app.ts', analyzeModule(source, { fileName: 'app.ts' })],
    ])
    const paths = new Map([
        ['/app/src/app.ts', new Map(Object.entries(options.resolved ?? {}))],
    ])
    const { uses, diagnostics } = new PackageSelection([UI, KIT]).select(
        modules,
        paths,
        new Map(Object.entries(options.others ?? {}))
    )
    return {
        ui: [...uses.find((use) => use.linked === UI)!.modules],
        kit: [...uses.find((use) => use.linked === KIT)!.modules],
        codes: diagnostics.map((item) => item.code),
    }
}

describe('package selection', () => {
    test('a named import: the modules exports lists for it, with their static dependencies', () => {
        assert.deepEqual(
            select(
                `import { badgeClass } from '@acme/ui'\nexport const a = badgeClass\n`
            ),
            { ui: ['src/badge.ts'], kit: [], codes: ['TX1610'] }
        )
        assert.deepEqual(
            select(
                `import { view } from '@acme/ui/view'\nexport const a = view\n`
            ).ui,
            ['src/cases.ts', 'src/view.ts']
        )
    })

    test('export { name } from takes that name; import type and a stylesheet import take nothing', () => {
        assert.deepEqual(select(`export { badgeClass } from '@acme/ui'\n`).ui, [
            'src/badge.ts',
        ])
        for (const source of [
            `import type { badgeClass } from '@acme/ui'\nexport type A = typeof badgeClass\n`,
            `import '@acme/ui/styles.css'\nexport const a = 1\n`,
        ])
            assert.deepEqual(select(source), {
                ui: [],
                kit: [],
                codes: ['TX1610', 'TX1610'],
            })
    })

    test('every import that names nothing takes the whole package, then its imports of other packages', () => {
        for (const source of [
            `import '@acme/ui'\n`,
            `import * as ui from '@acme/ui'\nexport const a = ui\n`,
            `export * from '@acme/ui'\n`,
            `export const a = () => import('@acme/ui')\n`,
            `declare const require: (id: string) => unknown\nexport const a = require('@acme/ui')\n`,
            `import ui = require('@acme/ui')\nexport const a = ui\n`,
            `import { unknownName } from '@acme/ui'\nexport const a = unknownName\n`,
        ])
            assert.deepEqual(
                select(source),
                { ui: ALL_UI, kit: [], codes: ['TX1610'] },
                source
            )
    })

    test('a file TX does not parse whose text names the package takes the whole package', () => {
        assert.deepEqual(
            select('export const a = 1\n', {
                others: {
                    '/app/src/page.html': `<script type="module">import '@acme/ui'</script>`,
                },
            }).ui,
            ALL_UI
        )
    })

    test("an import resolved under the package's root belongs to it, whatever its specifier", () => {
        assert.deepEqual(
            select(
                `import { badgeClass } from '#ui'\nexport const a = badgeClass\n`,
                {
                    resolved: {
                        '#ui': '/app/node_modules/@acme/ui/dist/index.js',
                    },
                }
            ).ui,
            ['src/badge.ts']
        )
    })

    test("a name's imports of another package reach a fixpoint across a cycle, and select both", () => {
        assert.deepEqual(
            select(
                `import { kitUser } from '@acme/ui'\nexport const a = kitUser\n`
            ),
            {
                ui: ['src/badge.ts', 'src/cases.ts', 'src/view.ts'],
                kit: ['src/kit.ts'],
                codes: [],
            }
        )
    })
})
