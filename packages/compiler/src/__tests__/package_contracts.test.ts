/**
 * Style Contracts in packages: a contract a configured package exports, reached through the
 * `PackageContracts` port, certifies `contract.style({...})` exactly as a local contract does (TX1301, TX1302, TX1304,
 * TX1305), through a named import, an aliased one and a namespace import. The port here is a test double answering
 * from a fixed list; the session attributes real imports.
 */
import assert from 'node:assert/strict'
import { declarationCells, type PackageStyleContract } from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { analyzeModule, type ModuleAnalysis } from '@tailwind-x/frontend'
import { PackageContractExport, type PackageContracts } from '../index.ts'
import { compileSources } from './support/sources.ts'

const cellsOf = (...properties: string[]): string[] =>
    properties.flatMap((property) =>
        declarationCells({ property, link: false })
    )

const FACTS = {
    'bg-red-50': { key: 'backgroundColor', cells: cellsOf('backgroundColor') },
    'text-white': { key: 'color', cells: cellsOf('color') },
    'p-8': { key: 'padding', cells: cellsOf('padding') },
    'placeholder-gray-400': {
        key: 'color',
        cells: cellsOf('color'),
        target: '&::placeholder',
    },
    group: { key: 'marker', cells: [] },
} as const

const FACADE = `import { tx } from '@tailwind-x/core'\n`

const CARD: PackageStyleContract = {
    module: 'src/card.ts',
    exportName: 'cardXstyle',
    name: '@acme/Card.xstyle',
    keys: ['backgroundColor', 'color'],
}

/** Answers `@acme/ui`'s one contract, by its export name. */
class FixedContracts implements PackageContracts {
    readonly asked: string[] = []

    contract(fromModule: string, specifier: string, exportName: string) {
        this.asked.push(`${fromModule} ${specifier} ${exportName}`)
        return specifier === '@acme/ui' && exportName === CARD.exportName
            ? CARD
            : undefined
    }
}

const compile = (
    app: string,
    packages: PackageContracts | undefined = new FixedContracts()
) =>
    compileSources(
        { 'app.ts': app },
        FACTS,
        packages === undefined ? {} : { packages }
    )

describe('a package Style Contract', () => {
    test('certifies a value like a local contract with the same keys: the same bundles', () => {
        const packaged = compile(`import { cardXstyle } from '@acme/ui'
export const calm = cardXstyle.style({ backgroundColor: 'bg-red-50', color: 'text-white' })
`)
        assert.deepEqual(packaged.codes, [])
        const local = compileSources(
            {
                'card.ts': `${FACADE}export const cardXstyle = tx.defineStyleContract('@acme/Card.xstyle', { keys: ['backgroundColor', 'color'] })\n`,
                'app.ts': `import { cardXstyle } from './card.ts'
export const calm = cardXstyle.style({ backgroundColor: 'bg-red-50', color: 'text-white' })
`,
            },
            FACTS
        )
        assert.deepEqual(local.codes, [])
        const literal = (out: string) =>
            /export const calm = (\{"__txStyle".*\})/u.exec(out)?.[1]
        assert.ok(literal(packaged.out('app.ts')))
        assert.equal(
            literal(packaged.out('app.ts')),
            literal(local.out('app.ts'))
        )
    })

    test('admits exactly as a local contract: TX1301, TX1302, TX1304, with its name in the message', () => {
        const { program } = compile(`import { cardXstyle } from '@acme/ui'
export const roomy = cardXstyle.style({ padding: 'p-8' })
export const other = cardXstyle.style({ color: 'placeholder-gray-400' })
export const marker = cardXstyle.style({ utilities: 'group' })
`)
        assert.deepEqual(
            program.diagnostics.map((diagnostic) => diagnostic.code),
            ['TX1301', 'TX1302', 'TX1304']
        )
        assert.match(
            program.diagnostics[0]!.message,
            /^Contract @acme\/Card\.xstyle does not allow padding/u
        )
    })

    test('an aliased import and a namespace import reach it too', () => {
        const contracts = new FixedContracts()
        const { codes, out } = compile(
            `import { cardXstyle as card } from '@acme/ui'
import * as ui from '@acme/ui'
export const a = card.style({ color: 'text-white' })
export const b = ui.cardXstyle.style({ color: 'text-white' })
`,
            contracts
        )
        assert.deepEqual(codes, [])
        assert.match(out('app.ts'), /export const a = \{"__txStyle":1,/u)
        assert.match(out('app.ts'), /export const b = \{"__txStyle":1,/u)
        assert.ok(contracts.asked.includes('app.ts @acme/ui cardXstyle'))
    })

    test('a name the port does not know, and no port at all, leave the call as written', () => {
        const source = `import { motion } from '@acme/ui'
export const fade = motion.style({ opacity: 0 })
`
        for (const packages of [new FixedContracts(), undefined]) {
            const { codes, out } = compile(source, packages)
            assert.deepEqual(codes, [])
            assert.equal(out('app.ts'), source)
        }
    })
})

describe('the producer', () => {
    test('ships each exported contract in its declaring module, by every name it is exported under', () => {
        const root = '/work/acme'
        const sources: Record<string, string> = {
            'src/card.ts': `${FACADE}export const cardXstyle = tx.defineStyleContract('@acme/Card.xstyle', { keys: ['backgroundColor', 'color'] })
const hidden = tx.defineStyleContract('hidden', { keys: ['color'] })
export const notAContract = 1
`,
            'src/index.ts': `export { cardXstyle, cardXstyle as panelXstyle } from './card.ts'\n`,
        }
        const modules = new Map<string, ModuleAnalysis>(
            Object.entries(sources).map(([file, text]) => [
                `${root}/${file}`,
                analyzeModule(text, { fileName: `${root}/${file}` }),
            ])
        )
        const links = new Map(
            [...modules.keys()].map((file) => [
                file,
                new Map([[`./card.ts`, `${root}/src/card.ts`]]),
            ])
        )
        const exported = new PackageContractExport({
            modules,
            links,
            root,
        }).export()
        assert.deepEqual(
            [...exported],
            [
                [
                    'src/card.ts',
                    [{ ...CARD }, { ...CARD, exportName: 'panelXstyle' }],
                ],
            ]
        )
    })
})
