import { defineConfig } from 'tsdown'

/**
 * The published facade (architecture §5): every private `@tailwind-x/*` package is
 * bundled in; `@tailwind-x/runtime` and third-party packages stay
 * dependencies. The TUI's Ink, React and `@clack/prompts` (devDependencies of
 * `@tailwind-x/cli`) are inlined into the lazily imported chunks that use them,
 * as production builds; Ink's optional React DevTools stays an import
 * it makes only under `DEV=true`.
 */
export default defineConfig({
    // `child/main` is the user-code host child: the bundled client spawns dist/child/main.js next to it.
    entry: {
        index: 'src/index.ts',
        config: 'src/config.ts',
        entries: 'src/entries.ts',
        eslint: 'src/eslint.ts',
        internal: 'src/internal.ts',
        vite: 'src/vite.ts',
        webpack: 'src/webpack.ts',
        next: 'src/next.ts',
        postcss: 'src/postcss.ts',
        session: 'src/session.ts',
        // The webpack plugin names its loaders as `loaders/*.js` next to the bundled module (hosts `webpack/rules.ts`).
        'loaders/source_loader': 'src/loaders/source_loader.ts',
        'loaders/css_loader': 'src/loaders/css_loader.ts',
        bin: 'src/bin.ts',
        'child/main': 'src/host_child.ts',
    },
    format: ['esm'],
    dts: { generator: 'tsgo', tsconfig: './tsconfig.build.json' },
    // TypeScript names a type in a declaration it emits only through a module of its program. A project without `.tx/`
    // reaches `/internal` through the root alone, so the root's declarations load it: else its first errors are
    // "cannot be named", not the one that says to run `tx prepare`.
    footer: ({ fileName }) =>
        fileName === 'index.d.ts'
            ? 'export type {} from "./internal.js";'
            : undefined,
    fixedExtension: false,
    sourcemap: false,
    target: 'node22',
    clean: true,
    outDir: 'dist',
    // The licenses of the third-party packages `@tailwind-x/cli` inlines travel with the bundle.
    copy: ['../cli/dist/THIRD_PARTY_NOTICES.txt'],
    noExternal: [/^@tailwind-x\/(?!(?:core|runtime)(?:\/|$))/u],
    external: [
        'vite',
        'webpack',
        'next',
        'postcss',
        'eslint',
        'react-devtools-core',
    ],
    define: { 'process.env.NODE_ENV': '"production"' },
})
