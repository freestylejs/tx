/**
 * The module-resolution matrix as resolver requests. Each case is its own project tree; `expected` is the file TX
 * resolves (relative to the tree), or `null` when TX does not resolve it.
 */
import { json, packageFiles, type Files } from './workspace.ts'

export interface MatrixCase {
    readonly source: string
    readonly label: string
    readonly files: Files
    /** The importing file, relative to the tree. */
    readonly importer: string
    readonly specifier: string
    readonly expected: string | null
}

const EXTENSIONS = [
    'ts',
    'tsx',
    'js',
    'jsx',
    'mjs',
    'cjs',
    'mts',
    'cts',
] as const
const VALUE = 'export const value = 1;\n'
const CONSUMER = 'src/consumer.ts'
const TILDE = json({
    compilerOptions: {
        module: 'esnext',
        moduleResolution: 'bundler',
        paths: { '~/*': ['./src/*'] },
    },
})
const VALUE_PATHS = json({
    compilerOptions: {
        module: 'esnext',
        moduleResolution: 'bundler',
        paths: {
            '~/*': ['./src/*'],
            '@value/*': ['./src/values/*'],
            '@exact/tokens': ['./src/tokens.ts'],
            '@exact/handle': ['./src/handle.ts'],
        },
    },
})

function extensionMatrix(): MatrixCase[] {
    const source = 'extension_matrix'
    const cases: MatrixCase[] = []
    for (const extension of EXTENSIONS) {
        cases.push({
            source,
            label: `extensionless ./v reaches v.${extension}`,
            files: { [`src/v.${extension}`]: VALUE },
            importer: CONSUMER,
            specifier: './v',
            expected: `src/v.${extension}`,
        })
        cases.push({
            source,
            label: `index directory ./pkg reaches index.${extension}`,
            files: { [`src/pkg/index.${extension}`]: VALUE },
            importer: CONSUMER,
            specifier: './pkg',
            expected: `src/pkg/index.${extension}`,
        })
    }
    cases.push(
        {
            source,
            label: 'exact ./x.js wins over x.ts',
            files: { 'src/x.js': VALUE, 'src/x.ts': VALUE },
            importer: CONSUMER,
            specifier: './x.js',
            expected: 'src/x.js',
        },
        {
            source,
            label: 'dir.ts wins over dir/index.ts',
            files: { 'src/dir.ts': VALUE, 'src/dir/index.ts': VALUE },
            importer: CONSUMER,
            specifier: './dir',
            expected: 'src/dir.ts',
        },
        {
            source,
            label: 'a .cjs dependency resolves',
            files: { 'src/v.cjs': 'module.exports = {};\n' },
            importer: CONSUMER,
            specifier: './v.cjs',
            expected: 'src/v.cjs',
        },
        {
            source,
            label: 'side-effect ./side.js',
            files: { 'src/side.js': VALUE },
            importer: CONSUMER,
            specifier: './side.js',
            expected: 'src/side.js',
        }
    )
    return cases
}

/** The relative and alias specifier that reaches each source extension. */
function reachable(
    extension: (typeof EXTENSIONS)[number],
    alias: boolean
): string {
    const relative = {
        ts: 'v.js',
        tsx: 'v.js',
        js: 'v.js',
        mts: 'v.js',
        cts: 'v.js',
        jsx: 'v.jsx',
        mjs: 'v.mjs',
        cjs: 'v.cjs',
    }
    const aliased = {
        ts: 'v.js',
        tsx: 'v.js',
        js: 'v.js',
        mts: 'v.mts',
        cts: 'v.cts',
        jsx: 'v.jsx',
        mjs: 'v.mjs',
        cjs: 'v.cjs',
    }
    return alias ? `~/${aliased[extension]}` : `./${relative[extension]}`
}

function valueExtensionMatrix(): MatrixCase[] {
    return EXTENSIONS.flatMap((extension) =>
        [false, true].map((alias) => ({
            source: 'value_extension_matrix',
            label: `${alias ? 'alias' : 'relative'} ${reachable(extension, alias)} reaches v.${extension}`,
            files: { 'tsconfig.json': TILDE, [`src/v.${extension}`]: VALUE },
            importer: CONSUMER,
            specifier: reachable(extension, alias),
            expected: `src/v.${extension}`,
        }))
    )
}

function valueImportMatrix(): MatrixCase[] {
    const source = 'value_import_matrix'
    const files = {
        'tsconfig.json': VALUE_PATHS,
        'src/tokens.ts': VALUE,
        'src/handle.ts': VALUE,
    }
    const cases: MatrixCase[] = [
        ['./tokens.js', 'src/tokens.ts'],
        ['~/tokens.js', 'src/tokens.ts'],
        ['@exact/tokens', 'src/tokens.ts'],
        ['~/tokens', 'src/tokens.ts'],
        ['./handle.js', 'src/handle.ts'],
        ['~/handle.js', 'src/handle.ts'],
        ['@exact/handle', 'src/handle.ts'],
    ].map(([specifier, expected]) => ({
        source,
        label: `${specifier} reaches ${expected}`,
        files,
        importer: CONSUMER,
        specifier: specifier!,
        expected: expected!,
    }))
    cases.push(
        {
            source,
            label: '@value/tokens.js reaches src/values/tokens.ts',
            files: {
                'tsconfig.json': VALUE_PATHS,
                'src/values/tokens.ts': VALUE,
            },
            importer: CONSUMER,
            specifier: '@value/tokens.js',
            expected: 'src/values/tokens.ts',
        },
        {
            source,
            label: 're-export chain: ./barrel.js',
            files: {
                'tsconfig.json': VALUE_PATHS,
                'src/tokens.ts': VALUE,
                'src/barrel.ts': 'export { value } from "./tokens.js";\n',
            },
            importer: CONSUMER,
            specifier: './barrel.js',
            expected: 'src/barrel.ts',
        },
        {
            source,
            label: 're-export chain: the barrel reaches ./tokens.js',
            files: {
                'tsconfig.json': VALUE_PATHS,
                'src/tokens.ts': VALUE,
                'src/barrel.ts': 'export { value } from "./tokens.js";\n',
            },
            importer: 'src/barrel.ts',
            specifier: './tokens.js',
            expected: 'src/tokens.ts',
        }
    )
    return cases
}

function tsModuleResolverMatrix(): MatrixCase[] {
    const source = 'ts_module_resolver.matrix'
    const base = { 'tsconfig.json': TILDE, 'src/variants.ts': VALUE }
    const relativeBase = json({
        extends: './tsconfig.base.json',
        compilerOptions: { module: 'esnext' },
    })
    const scopedBase = json({
        compilerOptions: {
            module: 'esnext',
            moduleResolution: 'bundler',
            paths: { '~/*': ['../../../src/*'] },
        },
    })
    const one = (
        label: string,
        files: Files,
        specifier: string,
        expected: string | null
    ): MatrixCase => ({
        source,
        label,
        files,
        importer: 'src/modal.ts',
        specifier,
        expected,
    })
    return [
        one(
            'MC-05/06 wildcard alias with .js substitution',
            base,
            '~/variants.js',
            'src/variants.ts'
        ),
        one(
            'MC-07 extensionless wildcard alias',
            base,
            '~/variants',
            'src/variants.ts'
        ),
        one(
            'MC-08 exact alias without baseUrl',
            {
                'tsconfig.json': json({
                    compilerOptions: {
                        moduleResolution: 'bundler',
                        paths: { '~/variant': ['./src/variant.ts'] },
                    },
                }),
                'src/variant.ts': VALUE,
            },
            '~/variant',
            'src/variant.ts'
        ),
        one(
            'MC-09 wildcard suffix alias',
            {
                'tsconfig.json': json({
                    compilerOptions: {
                        moduleResolution: 'bundler',
                        paths: { '~/core/*': ['./src/core/*'] },
                    },
                }),
                'src/core/button.ts': VALUE,
            },
            '~/core/button',
            'src/core/button.ts'
        ),
        one(
            'MC-10 extends a relative base',
            {
                'tsconfig.base.json': TILDE,
                'tsconfig.json': relativeBase,
                'src/variants.ts': VALUE,
            },
            '~/variants.js',
            'src/variants.ts'
        ),
        one(
            'MC-10 extends a package base, paths rebased on the package',
            {
                ...packageFiles(
                    'node_modules/@scope/tsconfig',
                    { name: '@scope/tsconfig', version: '1.0.0' },
                    { 'base.json': scopedBase }
                ),
                'tsconfig.json': json({
                    extends: '@scope/tsconfig/base.json',
                    compilerOptions: { module: 'esnext' },
                }),
                'src/variants.ts': VALUE,
            },
            '~/variants.js',
            'src/variants.ts'
        ),
        one(
            'MC-13 relative ./variants.js',
            base,
            './variants.js',
            'src/variants.ts'
        ),
        one(
            'MC-14 alias without a tsconfig',
            { 'src/variants.ts': VALUE },
            '~/variants.js',
            null
        ),
        one('MC-16 a bare package that is not installed', base, 'react', null),
        one('MC-18 alias miss', base, '~/missing.js', null),
        one(
            'MC-19 malformed tsconfig',
            { 'tsconfig.json': '{ invalid json', 'src/variants.ts': VALUE },
            '~/variants.js',
            null
        ),
        one(
            'MC-19 malformed tsconfig: a relative import still resolves',
            { 'tsconfig.json': '{ invalid json', 'src/variants.ts': VALUE },
            './variants.js',
            'src/variants.ts'
        ),
    ]
}

function v7ResolverMatrix(): MatrixCase[] {
    const source = 'v7_resolver'
    const files = { 'tsconfig.json': TILDE, 'src/variants.ts': VALUE }
    return [
        {
            source,
            label: 'wildcard alias with .js substitution',
            files,
            importer: CONSUMER,
            specifier: '~/variants.js',
            expected: 'src/variants.ts',
        },
        {
            source,
            label: 'extensionless alias',
            files,
            importer: CONSUMER,
            specifier: '~/variants',
            expected: 'src/variants.ts',
        },
        {
            source,
            label: 'bare package specifier',
            files,
            importer: CONSUMER,
            specifier: 'react',
            expected: null,
        },
        {
            source,
            label: 'missing tsconfig',
            files: { 'src/variants.ts': VALUE },
            importer: CONSUMER,
            specifier: '~/variants.js',
            expected: null,
        },
    ]
}

function embeddedMatrix(): MatrixCase[] {
    const source = 'embedded_matrix'
    return ['vue', 'svelte', 'astro', 'mdx'].flatMap((host) => {
        const importer = `src/Component.${host}`
        const files = {
            'tsconfig.json': TILDE,
            'src/variants.ts': VALUE,
            'src/tokens.ts': VALUE,
            'src/handle.ts': VALUE,
            'src/side.js': VALUE,
            [`src/Other.${host}`]: VALUE,
        }
        return [
            ['./variants.js', 'src/variants.ts'],
            ['./side.js', 'src/side.js'],
            ['~/variants.js', 'src/variants.ts'],
            ['./tokens.js', 'src/tokens.ts'],
            ['~/tokens.js', 'src/tokens.ts'],
            ['./handle.js', 'src/handle.ts'],
            ['~/handle.js', 'src/handle.ts'],
            [`./Other.${host}`, `src/Other.${host}`],
        ].map(([specifier, expected]) => ({
            source,
            label: `${host}: ${specifier}`,
            files,
            importer,
            specifier: specifier!,
            expected: expected!,
        }))
    })
}

export function matrixCases(): MatrixCase[] {
    return [
        ...extensionMatrix(),
        ...valueExtensionMatrix(),
        ...valueImportMatrix(),
        ...tsModuleResolverMatrix(),
        ...v7ResolverMatrix(),
        ...embeddedMatrix(),
    ]
}
