import { defineConfig } from 'tsdown'

export default defineConfig({
    // The user-code host child is its own entry: the client spawns dist/child/main.js.
    entry: { index: 'src/index.ts', 'child/main': 'src/child/main.ts' },
    format: ['esm'],
    dts: { generator: 'tsgo', tsconfig: './tsconfig.build.json' },
    fixedExtension: false,
    sourcemap: false,
    target: 'node22',
    clean: true,
    outDir: 'dist',
})
