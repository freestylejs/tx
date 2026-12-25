import fs from 'node:fs'
import path from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { ChildResolverClient, type ResolveRequest } from '../index.ts'
import { json, workspace, writeFiles } from './support/workspace.ts'

test('a batch shares metadata observations, and later batches see changed and created inputs', async () => {
    const root = workspace({
        'tsconfig.json': json({ extends: './base.json' }),
        'base.json': json({
            compilerOptions: { paths: { alias: ['./src/one.ts'] } },
        }),
        'src/one.ts': '',
        'src/two.ts': '',
        'src/a.ts': '',
        'src/b.ts': '',
    })
    const resolver = new ChildResolverClient()
    onTestFinished(() => resolver.close())
    const requests: ResolveRequest[] = [
        {
            kind: 'source',
            from: path.join(root, 'src/a.ts'),
            specifier: 'alias',
        },
        {
            kind: 'source',
            from: path.join(root, 'src/b.ts'),
            specifier: 'alias',
        },
        {
            kind: 'source',
            from: path.join(root, 'src/a.ts'),
            specifier: './one',
        },
    ]
    const observed = async () => {
        const answers = await resolver.resolve(requests)
        const config = path.join(root, 'base.json')
        const missing = path.join(root, 'src/tsconfig.json')
        return {
            answers,
            bases: answers.map((answer) =>
                answer.metadata.find((read) => read.path === config)
            ),
            locals: answers.map((answer) =>
                answer.metadata.find((read) => read.path === missing)
            ),
        }
    }

    const first = await observed()
    expect(first.answers.map((answer) => answer.status)).toEqual([
        'resolved',
        'resolved',
        'resolved',
    ])
    expect(first.bases[0]?.digest).toEqual(expect.any(String))
    expect(first.locals[0]?.digest).toBeNull()
    expect(first.locals[0]?.missing).toBe(true)
    expect(first.bases[0]?.missing).toBe(false)
    for (const read of first.bases) expect(read).toBe(first.bases[0])
    for (const read of first.locals) expect(read).toBe(first.locals[0])
    expect(first.answers[1]?.metadata).toBe(first.answers[0]?.metadata)
    expect(first.answers[2]?.metadata).toBe(first.answers[0]?.metadata)

    writeFiles(root, {
        'base.json': json({
            compilerOptions: { paths: { alias: ['./src/two.ts'] } },
        }),
    })
    const edited = await observed()
    expect(edited.bases[0]?.digest).not.toBe(first.bases[0]?.digest)
    expect(edited.answers[0]).toMatchObject({
        status: 'resolved',
        path: path.join(root, 'src/two.ts'),
    })

    writeFiles(root, {
        'src/tsconfig.json': json({
            compilerOptions: { paths: { alias: ['./one.ts'] } },
        }),
    })
    const created = await observed()
    expect(created.locals[0]?.digest).toEqual(expect.any(String))
    expect(created.locals[0]?.missing).toBe(false)
    expect(created.bases.every((read) => read === undefined)).toBe(true)
    expect(created.answers[0]).toMatchObject({
        status: 'resolved',
        path: path.join(root, 'src/one.ts'),
    })
})

test('directory-relative answers do not outlive a newly created or removed config', async () => {
    const root = workspace({
        'src/a.ts': '',
        'src/b.ts': '',
        'src/one.ts': '',
        'src/two.ts': '',
    })
    const resolver = new ChildResolverClient()
    onTestFinished(() => resolver.close())
    const requests: ResolveRequest[] = ['a.ts', 'b.ts'].map((file) => ({
        kind: 'source',
        from: path.join(root, 'src', file),
        specifier: 'alias',
    }))
    const config = path.join(root, 'tsconfig.json')
    const before = await resolver.resolve(requests)
    expect(before.map((answer) => answer.status)).toEqual([
        'not-found',
        'not-found',
    ])
    expect(
        before[0]?.metadata.find((read) => read.path === config)?.missing
    ).toBe(true)
    writeFiles(root, {
        'tsconfig.json': json({
            compilerOptions: { paths: { alias: ['./src/one.ts'] } },
        }),
    })
    const after = await resolver.resolve(requests)
    for (const answer of after)
        expect(answer).toMatchObject({
            status: 'resolved',
            path: path.join(root, 'src/one.ts'),
        })
    fs.unlinkSync(config)
    const removed = await resolver.resolve(requests)
    expect(removed.map((answer) => answer.status)).toEqual([
        'not-found',
        'not-found',
    ])
    expect(
        removed[0]?.metadata.find((read) => read.path === config)?.missing
    ).toBe(true)
})
