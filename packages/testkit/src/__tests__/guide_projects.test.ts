/** The executable guides' markers: files by project, failure codes, `css=` classes and `run=tx` lines. */
import { describe, expect, test } from 'vitest'
import { commandArguments, guideProjects } from '../guide_projects.ts'

const GUIDE = [
    '# A guide',
    '```ts file=src/a.ts css=p-4,text-red-500',
    'export const a = 1',
    '```',
    '```ts',
    'not a file',
    '```',
    '```sh run=tx',
    '# a comment',
    'tx check --entry app   # one entry',
    'tx package --target linked --out-dir "dist/tx"',
    '```',
    '```ts file=src/b.ts project=wrong expect=TX1202',
    'export const b = 2',
    '```',
    '```sh run=tx project=wrong expect=TX1202',
    'tx check',
    '```',
    '',
].join('\n')

describe('guide projects', () => {
    test('blocks group by project; markers become files, codes, classes and runs', () => {
        const projects = guideProjects(GUIDE)
        expect([...projects.keys()]).toEqual(['main', 'wrong'])
        expect(projects.get('main')).toEqual({
            name: 'main',
            files: { 'src/a.ts': 'export const a = 1\n' },
            expected: null,
            css: ['p-4', 'text-red-500'],
            runs: [
                {
                    commands: [
                        ['check', '--entry', 'app'],
                        [
                            'package',
                            '--target',
                            'linked',
                            '--out-dir',
                            'dist/tx',
                        ],
                    ],
                    expected: null,
                    line: 8,
                },
            ],
        })
        expect(projects.get('wrong')).toMatchObject({
            files: { 'src/b.ts': 'export const b = 2\n' },
            expected: 'TX1202',
            runs: [{ commands: [['check']], expected: 'TX1202' }],
        })
    })

    test('a guide without markers has no project; a malformed marker throws', () => {
        expect(guideProjects('```ts\nconst x = 1\n```\n').size).toBe(0)
        expect(() => guideProjects('```sh run=npm\nnpm i\n```\n')).toThrow(
            /run=npm/u
        )
        expect(() =>
            guideProjects('```ts file=a.ts expect=1202\nx\n```\n')
        ).toThrow(/expect=1202/u)
        expect(() => commandArguments('npx tx check')).toThrow(/not a tx/u)
    })
})
