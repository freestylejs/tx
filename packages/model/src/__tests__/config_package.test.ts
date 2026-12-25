/**
 * `package`: the out-dir of each target `tx package` writes (`linked`, `precompiled`), the project's own. It names at
 * least one target, each a non-empty path; a preset cannot hold it; normalizing keeps it as written.
 */
import { describe, expect, test } from 'vitest'
import { normalizeConfig } from '../config/index.ts'
import { diagnosticsOf, ENTRY, problemsOf, SINGLE } from './support/config.ts'

describe('package targets', () => {
    test('one target or both are kept as written; normalizing again changes nothing', () => {
        for (const targets of [
            { linked: 'dist/tx' },
            { precompiled: 'dist/precompiled' },
            { linked: 'dist/tx', precompiled: 'dist/precompiled' },
        ]) {
            const single = normalizeConfig({ ...SINGLE, package: targets })
            expect(single.package).toEqual(targets)
            expect(normalizeConfig(single)).toEqual(single)
            expect(
                normalizeConfig({
                    entries: { app: ENTRY },
                    package: targets,
                }).package
            ).toEqual(targets)
        }
        expect(normalizeConfig(SINGLE).package).toBeUndefined()
    })

    test.each([
        ['no target', { package: {} }, ['package: package names no target']],
        [
            'an empty out-dir',
            { package: { linked: '' } },
            ['package.linked: package.linked must be a non-empty string'],
        ],
        [
            'a removed flag as a key',
            { package: { target: 'linked', outDir: 'dist/tx' } },
            [
                'package.target: unknown config key package.target',
                'package.outDir: unknown config key package.outDir',
                'package: package names no target',
            ],
        ],
        [
            'not an object',
            { package: 'dist/tx' },
            ['package: package must be an object'],
        ],
        [
            'in a preset',
            { presets: [{ package: { linked: 'dist/tx' } }] },
            [
                'presets[0].package: unknown config key presets[0].package; did you mean presets[0].packages?',
            ],
        ],
    ])('%s', (_name, raw, expected) => {
        expect(problemsOf({ ...SINGLE, ...raw })).toEqual(expected)
    })

    test('the fix names both targets', () => {
        const [problem] = diagnosticsOf({ ...SINGLE, package: {} })
        expect(problem?.code).toBe('TX0001')
        expect(problem?.suggestedResolution).toMatch(
            /package\.linked .*package\.precompiled/u
        )
    })
})
