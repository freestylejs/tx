import fs from 'node:fs'
import path from 'node:path'
import { ModuleAnalyzer } from '@tailwind-x/frontend'
import { tempProject } from '@tailwind-x/testkit'
import { expect, test, vi } from 'vitest'
import { ModuleGraph } from '../pipeline/module_graph.ts'
import type { ResolutionRead, ResolverClient } from '../resolver/index.ts'

test('metadata identity is captured once per lookup spelling and refreshed on retarget and creation', async () => {
    const root = tempProject({ 'a.json': '{}', 'b.json': '{}', 'c.json': '{}' })
    const at = (name: string) => path.join(root, name)
    const link = at('link.json')
    const alias = at('alias.json')
    const missing = at('missing.json')
    fs.symlinkSync('a.json', link)
    fs.symlinkSync('a.json', alias)
    const resolve: ResolverClient['resolve'] = async (requests) => {
        const groups = new Map<string, readonly ResolutionRead[]>()
        return requests.map(({ specifier }) => {
            const lookup =
                specifier === './alias'
                    ? alias
                    : specifier === './independent'
                      ? at('c.json')
                      : link
            let metadata = groups.get(lookup)
            if (metadata === undefined) {
                metadata = [
                    {
                        path: lookup,
                        kind: 'tsconfig',
                        digest: 'digest',
                        missing: false,
                    },
                    {
                        path: missing,
                        kind: 'tsconfig',
                        digest: fs.existsSync(missing) ? 'created' : null,
                        missing: !fs.existsSync(missing),
                    },
                ]
                groups.set(lookup, metadata)
            }
            return { status: 'not-found', message: 'not found', metadata }
        })
    }
    const graph = new ModuleGraph(new ModuleAnalyzer(), { resolve, close() {} })
    const modules = graph.analyze(
        new Map([
            [
                at('one.ts'),
                'import "./dep"; import "./other"; import "./alias"; import "./independent";',
            ],
            [at('two.ts'), 'import "./dep";'],
        ])
    )
    const realpath = vi.spyOn(fs.realpathSync, 'native')
    try {
        const first = await graph.link(modules)
        expect(first.asked).toBe(5)
        const additional = graph.analyze(
            new Map([[at('three.ts'), 'import "./dep";']])
        )
        expect((await graph.link(additional)).asked).toBe(1)
        expect(
            realpath.mock.calls.filter(([name]) => name === link)
        ).toHaveLength(1)
        expect(
            realpath.mock.calls.filter(([name]) => name === missing)
        ).toHaveLength(0)
        realpath.mockClear()
        graph.invalidate([{ file: at('unrelated.json'), kind: 'change' }])
        expect((await graph.link(modules)).asked).toBe(0)
        expect(realpath).not.toHaveBeenCalled()
        graph.invalidate([{ file: at('a.json'), kind: 'change' }])
        expect(realpath).not.toHaveBeenCalled()
        expect((await graph.link(modules)).asked).toBe(4)
        realpath.mockClear()
        graph.invalidate([{ file: alias, kind: 'change' }])
        expect(realpath).not.toHaveBeenCalled()
        expect((await graph.link(modules)).asked).toBe(4)
        fs.symlinkSync('b.json', at('next.json'))
        fs.renameSync(at('next.json'), link)
        graph.invalidate([{ file: link, kind: 'change' }])
        expect((await graph.link(modules)).asked).toBe(4)
        graph.invalidate([{ file: at('a.json'), kind: 'change' }])
        expect((await graph.link(modules)).asked).toBe(1)
        graph.invalidate([{ file: at('b.json'), kind: 'change' }])
        expect((await graph.link(modules)).asked).toBe(3)
        fs.writeFileSync(missing, '{}')
        graph.invalidate([{ file: missing, kind: 'add' }])
        const next = await graph.link(modules)
        expect(next.asked).toBe(5)
        expect(
            next.metadata.find((read) => read.path === missing)?.digest
        ).toBe('created')
    } finally {
        realpath.mockRestore()
    }
})
