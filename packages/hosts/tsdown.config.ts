import { defineConfig } from 'tsdown'

export default defineConfig({
    // The webpack loaders sit next to the module that names them (`webpack/rules.ts`): `loaders/*.js` beside it.
    entry: {
        index: 'src/index.ts',
        'webpack/index': 'src/webpack/index.ts',
        'webpack/loaders/source_loader': 'src/webpack/loaders/source_loader.ts',
        'webpack/loaders/css_loader': 'src/webpack/loaders/css_loader.ts',
        'next/index': 'src/next/index.ts',
        'postcss/index': 'src/postcss/index.ts',
    },
    format: ['esm'],
    dts: { generator: 'tsgo', tsconfig: './tsconfig.build.json' },
    fixedExtension: false,
    sourcemap: false,
    target: 'node22',
    clean: true,
    outDir: 'dist',
    external: ['vite', 'webpack', 'next', 'postcss'],
})
