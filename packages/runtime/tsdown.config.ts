import { defineConfig } from 'tsdown'

export default defineConfig({
    entry: ['src/merge.ts', 'src/recipe.ts', 'src/theme.ts', 'src/internal.ts'],
    format: ['esm'],
    dts: { generator: 'tsgo', tsconfig: './tsconfig.build.json' },
    fixedExtension: false,
    sourcemap: false,
    target: 'es2022',
    clean: true,
    outDir: 'dist',
})
