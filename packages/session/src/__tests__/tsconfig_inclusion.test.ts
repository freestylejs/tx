/**
 * TX0009 (docs/reference/diagnostics.md): whether the owner tsconfig's effective file set holds the generated
 * `env.d.ts`, judged as TypeScript selects files (JSONC, `extends`, `include`/`files`/`exclude`, the dot-directory
 * rule, `references`), and the exact line the diagnostic asks the author to add. An `exclude` case is witnessed by
 * TypeScript's own file selection before and after the advised line.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { tempProject } from '@tailwind-x/testkit'
import ts from '@typescript/typescript6'
import { describe, test } from 'vitest'
import { TsconfigInclusion } from '../types/tsconfig_inclusion.ts'

/** TypeScript's own selection: whether the program `config` describes holds `file`. */
function typescriptSelects(config: string, file: string): boolean {
    const parsed = ts.getParsedCommandLineOfConfigFile(
        config,
        {},
        {
            ...ts.sys,
            onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
                throw new Error(String(diagnostic.messageText))
            },
        }
    )
    const wanted = fs.realpathSync(file)
    return (parsed?.fileNames ?? []).some(
        (name) => fs.existsSync(name) && fs.realpathSync(name) === wanted
    )
}

async function check(files: Record<string, string>, env = '.tx/env.d.ts') {
    const root = tempProject(files)
    return {
        root,
        diagnostic: await new TsconfigInclusion(root).check(
            path.join(root, env)
        ),
    }
}

const json = (value: unknown) => JSON.stringify(value, null, 4)

describe('TX0009: the tsconfig includes the generated env.d.ts', () => {
    test('no tsconfig, or one that includes it by name, by a pattern or by files: nothing to say', async () => {
        assert.equal((await check({ 'a.ts': '' })).diagnostic, null)
        for (const config of [
            { include: ['src', '.tx/env.d.ts'] },
            { include: ['src', '.tx/**/*'] },
            { files: ['.tx/env.d.ts'], include: ['src'] },
        ])
            assert.equal(
                (await check({ 'tsconfig.json': json(config) })).diagnostic,
                null,
                JSON.stringify(config)
            )
    })

    test('an include without it is TX0009 at the include, naming the exact line to add', async () => {
        const { root, diagnostic } = await check({
            'tsconfig.json': '{\n    // the app\n    "include": ["src",],\n}\n',
        })
        assert.deepEqual(diagnostic, {
            code: 'TX0009',
            message:
                "tsconfig.json does not include .tx/env.d.ts, so TypeScript reads tailwind-x without this project's generated types",
            suggestedResolution:
                'Add ".tx/env.d.ts" to the "include" of tsconfig.json.',
            location: {
                file: path.join(root, 'tsconfig.json'),
                line: 3,
                column: 5,
            },
        })
    })

    test('wildcards skip the dot-directory; .tx alone names a file; an exclude removes it; no include at all is the default **/*', async () => {
        for (const config of [
            { include: ['**/*'] },
            // A last segment with a dot names a file, not a directory: TypeScript's rule.
            { include: ['src', '.tx'] },
            { include: ['src', '.tx/env.d.ts'], exclude: ['.tx'] },
        ])
            assert.equal(
                (await check({ 'tsconfig.json': json(config) })).diagnostic
                    ?.code,
                'TX0009',
                JSON.stringify(config)
            )
        const { diagnostic } = await check({
            'tsconfig.json': json({ compilerOptions: { strict: true } }),
        })
        assert.equal(
            diagnostic?.suggestedResolution,
            `Add "include": ["**/*", ".tx/env.d.ts"] to tsconfig.json: TypeScript's default include skips the dot-directory.`
        )
    })

    test('an inherited include names the config that declares it, with the path relative to it', async () => {
        const { diagnostic } = await check({
            'tsconfig.json': json({ extends: './config/base' }),
            'config/base.json': json({ include: ['../src'] }),
        })
        assert.equal(
            diagnostic?.suggestedResolution,
            'tsconfig.json takes its "include" from config/base.json through extends: add "../.tx/env.d.ts" to the "include" of config/base.json.'
        )
        const included = await check({
            'tsconfig.json': json({ extends: ['./a.json', '@acme/tsconfig'] }),
            'a.json': json({ include: ['src'] }),
            'node_modules/@acme/tsconfig/package.json': json({
                tsconfig: 'app.json',
            }),
            'node_modules/@acme/tsconfig/app.json': json({
                include: ['../../../src', '../../../.tx/env.d.ts'],
            }),
        })
        assert.equal(included.diagnostic, null, 'the last extends entry wins')
    })

    test('tsconfig.app.json owns the sources first; a solution config counts through its references', async () => {
        const app = await check({
            'tsconfig.json': json({ include: ['src', '.tx/env.d.ts'] }),
            'tsconfig.app.json': json({ include: ['src'] }),
        })
        assert.match(app.diagnostic?.message ?? '', /^tsconfig\.app\.json /u)
        const solution = (web: unknown) =>
            check({
                'tsconfig.json': json({
                    files: [],
                    references: [{ path: './tsconfig.web.json' }],
                }),
                'tsconfig.web.json': json(web),
            })
        assert.equal(
            (await solution({ include: ['src', '.tx/env.d.ts'] })).diagnostic,
            null
        )
        assert.equal(
            (await solution({ include: ['src'] })).diagnostic
                ?.suggestedResolution,
            'Add ".tx/env.d.ts" to the "include" of tsconfig.web.json.'
        )
    })

    test('an exclude that removes it: TX0009 at the exclude names the "files" line, and TypeScript selects the file once it is written', async () => {
        const cases: {
            readonly files: Record<string, string>
            readonly excludedBy: string
            readonly fix: string
            readonly fixed: Record<string, unknown>
        }[] = [
            {
                // Already in include: the include advice would change nothing.
                files: {
                    'tsconfig.json': json({
                        include: ['src', '.tx/env.d.ts'],
                        exclude: ['.tx'],
                    }),
                },
                excludedBy: '".tx" in the "exclude" of tsconfig.json',
                fix: 'add "files": [".tx/env.d.ts"] to tsconfig.json',
                fixed: {
                    'tsconfig.json': {
                        include: ['src', '.tx/env.d.ts'],
                        exclude: ['.tx'],
                        files: ['.tx/env.d.ts'],
                    },
                },
            },
            {
                files: {
                    'tsconfig.json': json({
                        files: ['src/main.ts'],
                        include: ['src'],
                        exclude: ['**/.*'],
                    }),
                },
                excludedBy: '"**/.*" in the "exclude" of tsconfig.json',
                fix: 'add ".tx/env.d.ts" to the "files" of tsconfig.json',
                fixed: {
                    'tsconfig.json': {
                        files: ['src/main.ts', '.tx/env.d.ts'],
                        include: ['src'],
                        exclude: ['**/.*'],
                    },
                },
            },
            {
                files: { 'tsconfig.json': json({ exclude: ['.tx'] }) },
                excludedBy: '".tx" in the "exclude" of tsconfig.json',
                fix: 'add "include": ["**/*"] and "files": [".tx/env.d.ts"] to tsconfig.json',
                fixed: {
                    'tsconfig.json': {
                        exclude: ['.tx'],
                        include: ['**/*'],
                        files: ['.tx/env.d.ts'],
                    },
                },
            },
            {
                files: {
                    'tsconfig.json': json({
                        extends: './base.json',
                        include: ['src'],
                    }),
                    'base.json': json({ exclude: ['.tx'] }),
                },
                excludedBy: '".tx" in the "exclude" of base.json',
                fix: 'add "files": [".tx/env.d.ts"] to tsconfig.json',
                fixed: {
                    'tsconfig.json': {
                        extends: './base.json',
                        include: ['src'],
                        files: ['.tx/env.d.ts'],
                    },
                },
            },
        ]
        for (const { files, excludedBy, fix, fixed } of cases) {
            const { root, diagnostic } = await check({
                ...files,
                'src/main.ts': 'export {}\n',
                '.tx/env.d.ts': 'export {}\n',
            })
            const config = path.join(root, 'tsconfig.json')
            const env = path.join(root, '.tx', 'env.d.ts')
            assert.equal(typescriptSelects(config, env), false, excludedBy)
            const declaring = excludedBy.endsWith('base.json')
                ? 'base.json'
                : 'tsconfig.json'
            const text = files[declaring]!
            assert.deepEqual(
                diagnostic?.suggestedResolution,
                `tsconfig.json excludes .tx/env.d.ts (${excludedBy}), and "exclude" filters "include" but not "files": ${fix}.`
            )
            assert.deepEqual(diagnostic?.location, {
                file: path.join(root, declaring),
                line:
                    text
                        .split('\n')
                        .findIndex((line) => line.includes('"exclude"')) + 1,
                column: 5,
            })
            for (const [name, value] of Object.entries(fixed))
                fs.writeFileSync(path.join(root, name), json(value))
            assert.equal(typescriptSelects(config, env), true, fix)
            assert.equal(await new TsconfigInclusion(root).check(env), null)
        }
    })

    test('typegen.output moves the file the check asks for', async () => {
        const { diagnostic } = await check(
            { 'tsconfig.json': json({ include: ['src', '.tx/env.d.ts'] }) },
            'types-out/env.d.ts'
        )
        assert.equal(
            diagnostic?.suggestedResolution,
            'Add "types-out/env.d.ts" to the "include" of tsconfig.json.'
        )
    })
})
