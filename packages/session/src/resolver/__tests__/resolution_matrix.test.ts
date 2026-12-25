/**
 * The resolver child answers the module-resolution matrix exactly, and every answer that differs
 * from TypeScript 6's bundler resolution is a named, expected divergence.
 */
import path from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { ChildResolverClient, type ResolveRequest } from '../index.ts'
import { matrixCases, type MatrixCase } from './support/matrix_cases.ts'
import { typeScriptResolution } from './support/ts_resolution.ts'
import { workspace } from './support/workspace.ts'

const client = new ChildResolverClient({ deadlineMs: 20_000 })
afterAll(() => client.close())

/**
 * Where TX deliberately differs from TypeScript's bundler resolution:
 * - an extensionless specifier and an index directory also reach `.mjs`, `.cjs`, `.mts` and `.cts` files;
 * - the exact file of a specifier wins (`./x.js` is `x.js` even when `x.ts` exists; TypeScript prefers `x.ts`);
 * - `./v.js` also reaches `v.mts` and `v.cts` (TypeScript maps `.js` to `.ts`/`.tsx` only);
 * - an exact framework file (`./Other.vue`) resolves, so the caller can name it (TX1504); TypeScript knows no `.vue`.
 */
const EXPECTED_DIVERGENCES = [
    ...['mjs', 'cjs', 'mts', 'cts'].flatMap((extension) => [
        `extension_matrix: extensionless ./v reaches v.${extension}`,
        `extension_matrix: index directory ./pkg reaches index.${extension}`,
    ]),
    'extension_matrix: exact ./x.js wins over x.ts',
    'value_extension_matrix: relative ./v.js reaches v.mts',
    'value_extension_matrix: relative ./v.js reaches v.cts',
    'embedded_matrix: vue: ./Other.vue',
    'embedded_matrix: svelte: ./Other.svelte',
    'embedded_matrix: astro: ./Other.astro',
    'embedded_matrix: mdx: ./Other.mdx',
].toSorted()

interface Prepared {
    readonly matrixCase: MatrixCase
    readonly root: string
    readonly request: ResolveRequest
}

function prepare(): Prepared[] {
    return matrixCases().map((matrixCase) => {
        const files = { [matrixCase.importer]: '', ...matrixCase.files }
        const root = workspace(files)
        return {
            matrixCase,
            root,
            request: {
                kind: 'source',
                specifier: matrixCase.specifier,
                from: path.join(root, matrixCase.importer),
            },
        }
    })
}

test('the resolver child answers the resolution matrix; divergences from TypeScript are the named ones', async () => {
    const prepared = prepare()
    const answers = await client.resolve(prepared.map((item) => item.request))
    const relative = (root: string, file: string | null) =>
        file === null ? null : path.relative(root, file)
    const mismatches: string[] = []
    const divergences: string[] = []
    const bySource = new Map<string, number>()
    for (const [index, { matrixCase, root, request }] of prepared.entries()) {
        const answer = answers[index]!
        const actual =
            answer.status === 'resolved' ? relative(root, answer.path) : null
        bySource.set(
            matrixCase.source,
            (bySource.get(matrixCase.source) ?? 0) + 1
        )
        const label = `${matrixCase.source}: ${matrixCase.label}`
        if (actual !== matrixCase.expected) {
            mismatches.push(
                `${label}: expected ${matrixCase.expected}, got ${actual} (${answer.status === 'not-found' ? answer.message : ''})`
            )
        }
        const typescript = relative(
            root,
            typeScriptResolution(request.specifier, request.from)
        )
        if (typescript !== actual) divergences.push(`${label}`)
        if (typescript !== actual)
            process.stdout.write(
                `divergence ${label}: tx=${actual} typescript=${typescript}\n`
            )
    }
    process.stdout.write(
        `c matrix ${JSON.stringify({ cases: prepared.length, bySource: Object.fromEntries(bySource), divergences: divergences.length })}\n`
    )
    expect(mismatches).toEqual([])
    expect(divergences.toSorted()).toEqual(EXPECTED_DIVERGENCES)

    // MC-17: identical runs give identical answers.
    expect(await client.resolve(prepared.map((item) => item.request))).toEqual(
        answers
    )
}, 120_000)
