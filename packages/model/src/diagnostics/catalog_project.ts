import type { TxDiagnosticCatalogEntry } from './entry.ts'

/** TX0xxx configuration, files and build state; TX14xx the Tailwind and scanner install; TX18xx transforms, runtime facades and build hosts. */
export const PROJECT_DIAGNOSTICS = {
    TX0001: {
        code: 'TX0001',
        title: 'Invalid configuration or entry',
        summary:
            'The TX configuration file, a selected entry ID, or a CLI/bundler invocation is invalid or out of sync with the files on disk.',
        causes: [
            'tx.config.ts is missing, does not default-export a config object, or contains an unknown option.',
            'An entry ID passed to --entry or defaultEntry does not exist in entries, or uses invalid path characters.',
            'A CLI inspection command (tx inspect, tx inspect-token, tx inspect-theme) was called without a required query or with an unknown handle ID.',
            'A source file changed on disk while a build or Webpack loader was reading it, or tx init was run where tx.config.ts already exists.',
            'An entry\'s theme locator ("<module>#<export>") does not name a tx.createTheme() Theme Family exported by one of that entry\'s sources.',
            'tx package was run with a config whose package names no target (package.linked or package.precompiled).',
            'A configured Vite CSS entry is not a supported global stylesheet filename, for example a CSS Modules filename (.module.css or .module.pcss).',
        ],
        fix: 'Check tx.config.ts against the configuration reference, pass a known entry ID to --entry, or run tx init in a project without an existing config.',
        example: {
            wrong: `export default defineConfig({\n  entries: {\n    app: { css: './src/styles.css', include: ['./src/**/*.{ts,tsx}'], ouput: './dist/styles.css' },\n  },\n})`,
            right: `export default defineConfig({\n  entries: {\n    app: { css: './src/styles.css', include: ['./src/**/*.{ts,tsx}'], output: './dist/styles.css' },\n  },\n})`,
        },
        guide: 'docs/guides/integrations.md#cli',
    },

    TX0004: {
        code: 'TX0004',
        title: 'Path outside project boundary or invalid file',
        summary:
            'A source, CSS output, typegen output, package output or signing key path points outside the project root, overlaps another output or traverses a symlink, or a path TX writes cannot be written.',
        causes: [
            'A configured path (include, output, typegen.output, package.linked, package.precompiled, or privateKeyFile) or CSS @source pattern resolves outside the project directory.',
            'Two entries write CSS to the same output path, or an entry CSS output overlaps the generated .tx directory.',
            'A source file, directory, or cache entry is a symbolic link or special filesystem node instead of a regular file.',
            'The knowledge store node_modules/.cache/tailwind-x is not writable, or a file exists where it belongs.',
        ],
        fix: 'Keep all include, @source, output, and signing-key paths inside the project root as regular files, keep node_modules/.cache/tailwind-x writable, or build external monorepo packages with "tx package" and link them via "packages" and "trust.packageAllowlist" in tx.config.ts.',
        example: {
            wrong: `export default defineConfig({\n  entries: {\n    app: { css: './src/styles.css', include: ['./src/**/*.{ts,tsx}'], output: '../outside/styles.css' },\n  },\n})`,
            right: `export default defineConfig({\n  entries: {\n    app: { css: './src/styles.css', include: ['./src/**/*.{ts,tsx}'], output: './dist/styles.css' },\n  },\n})`,
        },
        guide: 'docs/guides/integrations.md#generated-project-environment',
    },

    TX0009: {
        code: 'TX0009',
        title: 'Generated types not included by tsconfig',
        summary:
            'The project tsconfig does not include the generated .tx/env.d.ts file, so TypeScript and your editor read tailwind-x without your project types. This is a warning: it fails no install, tx init or tx prepare.',
        causes: [
            '.tx/env.d.ts is missing from the include array of tsconfig.app.json or tsconfig.json.',
            'The tsconfig inherits its include through extends, so tx init left it unchanged and printed the line to add to the config that declares it.',
            'An "exclude" pattern such as ".tx" or "**/.*" removes .tx/env.d.ts from every include line, so tx init left the tsconfig unchanged and printed the "files" line to add: TypeScript does not filter "files" by "exclude".',
            'typegen.output was changed in tx.config.ts without updating tsconfig.json to include the new <typegen.output>/env.d.ts path.',
            'A wildcard such as "**/*", or one a framework such as Next.js generates, was expected to match .tx/env.d.ts, but TypeScript skips dot-directories unless explicitly named.',
        ],
        fix: 'Add ".tx/env.d.ts" (or your configured "<typegen.output>/env.d.ts") to the "include" array of the tsconfig that covers your source files. When its "exclude" removes the path, list it in "files" instead, which "exclude" does not filter.',
        example: {
            wrong: `{\n  "include": ["src"]\n}`,
            right: `{\n  "include": ["src", ".tx/env.d.ts"]\n}`,
        },
        guide: 'docs/guides/integrations.md#generated-project-environment',
    },

    TX0010: {
        code: 'TX0010',
        title: 'Include pattern matches no file',
        summary:
            'An entry include glob in tx.config.ts did not match any source file on disk.',
        causes: [
            'The include pattern has a typo in its directory name or file extension list.',
            'The directory named by the pattern has no matching source files yet or all matching files were excluded by exclude.',
        ],
        fix: 'Update the entry include pattern in tx.config.ts so it matches your source files, or remove the unused pattern.',
        example: {
            wrong: `export default defineConfig({\n  entries: { app: { css: './src/styles.css', include: ['./scr/**/*.{ts,tsx}'] } },\n})`,
            right: `export default defineConfig({\n  entries: { app: { css: './src/styles.css', include: ['./src/**/*.{ts,tsx}'] } },\n})`,
        },
        guide: 'docs/guides/integrations.md#cli',
    },

    TX1401: {
        code: 'TX1401',
        title: 'Loaded Tailwind state does not match the installed Tailwind',
        summary:
            'The Tailwind state the user-code host loaded for an entry came from a different tailwindcss version than the one the project root resolves now.',
        causes: [
            'tailwindcss was upgraded, downgraded or reinstalled while a dev server or a watching check kept the state of the previous version loaded.',
        ],
        fix: 'Run the build again, or save the entry CSS so the session loads the state again; TX resolves tailwindcss from the project root only.',
    },

    TX1402: {
        code: 'TX1402',
        title: 'Tailwind could not load the entry',
        summary:
            'The user-code host could not resolve tailwindcss from the project root, or your Tailwind failed to load the entry CSS: a missing file, a CSS syntax error, a broken @import, or a @plugin or @config that could not be found or threw.',
        causes: [
            'tailwindcss is not installed in the project; TX never uses a copy of its own.',
            'The entry css file configured in tx.config.ts does not exist, or contains a CSS syntax error, a broken @import, or a malformed @source rule.',
            'A JavaScript @plugin or @config referenced by the CSS entry could not be resolved or threw an error while Tailwind loaded it.',
        ],
        fix: 'Install tailwindcss in the project (pnpm add -D tailwindcss), check that the entry css file exists, and fix the syntax, @import, @plugin or @config error the message names.',
        guide: 'docs/guides/integrations.md#cli',
    },

    TX1403: {
        code: 'TX1403',
        title: 'Candidate canonicalization failure',
        summary:
            'A style value or @source inline() candidate is not a valid Tailwind utility in your project Tailwind installation.',
        causes: [
            'A plain CSS value (such as padding: "1rem" or color: "#ff0000") was written instead of a Tailwind utility ("p-4", "p-[1rem]", "text-[#ff0000]").',
            'A utility omitted its configured Tailwind prefix (such as "p-4" instead of "tw:p-4" for prefix(tw)).',
            'A candidate in @source inline("...") in the entry CSS failed to parse.',
        ],
        fix: 'Write a Tailwind utility ("p-4" or "p-[1rem]"), including the configured prefix ("tw:p-4" for prefix(tw)); check @source inline() classes too.',
        reserved:
            'Reserved; malformed style candidates report TX1201 and unavailable utilities report TX1202',
        example: {
            wrong: `const box = tx.style({\n  padding: '1rem',\n})`,
            right: `const box = tx.style({\n  padding: 'p-4',\n})`,
        },
        guide: 'docs/guides/styling.md#explicit-property-candidates-and-unclassified-utilities',
    },

    TX1404: {
        code: 'TX1404',
        title: 'Unsupported Tailwind installation',
        summary:
            'The tailwindcss package the project root resolves is not a Tailwind CSS 4.x release, or does not expose the compile and design-system functions TX reads.',
        causes: [
            'tailwindcss 3.x (or another major version) is installed; TX requires Tailwind CSS 4.x.',
            'The installed tailwindcss package is corrupted or patched, so its package.json, its compile function or a design-system function TX reads is missing.',
        ],
        fix: 'Install a supported Tailwind CSS 4.x release in the project root (run tx doctor to check your installed version).',
        guide: 'docs/guides/integrations.md#cli',
    },

    TX1405: {
        code: 'TX1405',
        title: 'Scanner capability probe failed',
        summary:
            'The @tailwindcss/oxide scanner package could not be resolved from the project root, or failed its load-time check.',
        causes: [
            '@tailwindcss/oxide is not installed in the project dependencies.',
            'The Oxide native binary does not load on this platform, or its Scanner does not expose the behavior TX needs.',
        ],
        fix: 'Install a working @tailwindcss/oxide in the project (pnpm add -D @tailwindcss/oxide) with its native binary for this platform. Tailwind and Oxide need not have identical version strings. A running dev server picks up the change.',
        guide: 'docs/guides/integrations.md#cli',
    },

    TX1406: {
        code: 'TX1406',
        title: 'Tailwind host stopped',
        summary:
            'The process that runs your Tailwind, its plugins and tx.config.ts did not answer in time, crashed or exited, so TX stopped it and published nothing; the previous output stays in place.',
        causes: [
            'A Tailwind plugin, @config file or tx.config.ts runs forever, for example an endless loop or a wait on a network or file that never answers.',
            'A plugin or config crashes the process, or calls process.exit().',
        ],
        fix: 'Fix the plugin or config the message names (its output is quoted), then build again; TX starts a fresh host on the next run.',
        guide: 'docs/guides/integrations.md#cli',
    },

    TX1407: {
        code: 'TX1407',
        title: 'Theme namespace capability not certified',
        summary:
            'A defensive guard: the theme-namespace records of a project utility root differ between the composed state (the entry CSS with the generated token and theme projection) and the environment state (the entry CSS alone), so a token would reach classes the entry does not have. No known Tailwind 4.x project triggers it.',
        causes: [
            "A plugin or @utility whose theme namespace requests change once the generated projection is added. Tailwind's own utilities, @utility with --value() or --modifier(), and plugins whose values are fixed when they register request the same namespaces in both states.",
        ],
        fix: 'Check @theme variable prefixes and @utility definitions in your CSS entry, then run tx prepare or tx build again.',
        guide: 'docs/guides/tokens-and-themes.md#generated-projection',
    },

    TX1801: {
        code: 'TX1801',
        title: 'Source transform span mismatch',
        summary:
            'The source bytes passed to the JavaScript transformer did not match the analyzed file, or two compiler rewrites overlapped.',
        causes: [
            'Another bundler plugin or loader modified the source file before the Tailwind-X transform ran.',
            'The file changed on disk between analysis and transformation.',
        ],
        fix: 'Ensure the Tailwind-X plugin or pre-loader runs before other code transforms on TX source files, and rebuild.',
        guide: 'docs/guides/integrations.md#webpack',
    },

    TX1804: {
        code: 'TX1804',
        title: 'Entry facade used without the TX build integration',
        summary:
            'A module importing @tailwind-x/core/entries/<id> executed at runtime without being compiled by the Tailwind-X bundler integration.',
        causes: [
            'The Vite, Webpack, Next.js, or PostCSS Tailwind-X plugin is not configured in the build host.',
            'The file importing @tailwind-x/core/entries/<id> is not matched by that entry include patterns in tx.config.ts.',
        ],
        fix: 'Add the Tailwind-X plugin to your bundler configuration (for example @tailwind-x/core/vite in vite.config.ts) and include the source file in the entry include patterns in tx.config.ts.',
        guide: 'docs/guides/integrations.md#vite',
    },

    TX1810: {
        code: 'TX1810',
        title: 'Module resolution capability unavailable',
        summary:
            'A module resolver TX depends on could not answer, so TX could not decide where an import leads and stopped instead of guessing.',
        causes: [
            'The installed TypeScript does not provide the module resolution API TX uses to follow static imports in source modules.',
            'The child process that resolves stylesheet and plugin imports with Node rules could not start, failed or exited, for example when a Node permission model denies child processes.',
            'The resolution process gave no answer within its 30-second deadline, for example because a network or FUSE mount stalled the file system; TX stops that process and fails the command instead of waiting for it.',
        ],
        fix: 'Rerun the command. If it fails again, install a TypeScript version TX supports, allow child processes (--allow-child-process when the Node permission model is on), and check that the project files are readable and the file system answers.',
    },

    TX1811: {
        code: 'TX1811',
        title: 'Unsupported build host',
        summary:
            'withTailwindX() in Next.js was invoked under Turbopack, which Tailwind-X does not support.',
        causes: [
            'next dev or next build was run in Next.js 16 without the --webpack flag, so Next.js selected Turbopack by default.',
            '--turbo or --turbopack was passed to the Next.js CLI.',
        ],
        fix: 'Run Next.js in webpack mode: next dev --webpack and next build --webpack.',
        example: {
            wrong: `next build`,
            right: `next build --webpack`,
        },
        guide: 'docs/guides/integrations.md#nextjs',
    },
} as const satisfies Readonly<Record<string, TxDiagnosticCatalogEntry>>
