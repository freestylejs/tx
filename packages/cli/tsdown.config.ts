import { defineConfig } from 'tsdown'
import { thirdPartyNotices } from './third_party_notices.ts'

export default defineConfig({
    entry: ['src/index.ts'],
    format: ['esm'],
    dts: { generator: 'tsgo', tsconfig: './tsconfig.build.json' },
    fixedExtension: false,
    sourcemap: false,
    target: 'node22',
    clean: true,
    outDir: 'dist',
    plugins: [thirdPartyNotices()],
})
