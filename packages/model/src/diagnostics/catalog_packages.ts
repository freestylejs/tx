import type { TxDiagnosticCatalogEntry } from './entry.ts'

/** TX16xx linked and precompiled packages; TX17xx entry identity, linking and publication; TX19xx package publishing and CSS sharding. */
export const PACKAGES_DIAGNOSTICS = {
    TX1601: {
        code: 'TX1601',
        title: 'Compiler ABI mismatch',
        summary:
            'A linked package manifest, shard, or cache artifact has an incompatible format or digest, or tx package was asked for package content it cannot write.',
        causes: [
            'tx package was run without a package name or version in package.json (when --name or --version is not passed).',
            'A linked package manifest or shard on disk was corrupted or built with an incompatible ABI.',
            'A package attempted to export a Theme Family that re-themes another linked package Token Contract.',
            'Authored CSS in a precompiled package read TX token variables (--color-...) directly instead of styling themed elements with tx.',
        ],
        fix: 'Set "name" and "version" in package.json (or pass --name and --version to tx package), rebuild any corrupted or outdated linked packages, and style TX-themed elements with tx instead of reading TX token variables in package CSS.',
        example: {
            wrong: `{ "private": true }`,
            right: `{ "name": "@acme/ui", "version": "1.0.0" }`,
        },
        guide: 'docs/guides/integrations.md#cli',
    },

    TX1602: {
        code: 'TX1602',
        title: 'Consumer entry validation failure',
        summary:
            'A linked package could not be resolved or validated, or a class, prefix, or CSS import used by the package is incompatible with the consumer entry.',
        causes: [
            'A package listed in packages in tx.config.ts is not installed, has no .txm manifest, or has a malformed manifest or shard.',
            'A linked package uses a class that depends on an @theme variable, @utility, @custom-variant, or @plugin that the consumer entry CSS does not define.',
            'The linked package and consumer entry use different Tailwind prefix() settings.',
            'The project has multiple entries and links the package in some entries but not all while importing its precompiled CSS, or its linked and precompiled outputs come from different versions.',
            'tx.packageTokens(pkg, name) named a package that is not in the entry packages list or a contract name the package does not export.',
        ],
        fix: 'Ensure the package is installed and listed in packages for every entry that shares the build, define any required custom utilities, custom variants, or theme variables in your entry CSS with the same Tailwind prefix, and publish linked and precompiled outputs from the same release.',
        guide: 'docs/guides/tokens-and-themes.md#linked-package-themes',
    },

    TX1603: {
        code: 'TX1603',
        title: 'Missing required token/theme namespace',
        summary:
            'A linked package requires a Tailwind theme namespace that the consumer entry Tailwind installation does not provide.',
        causes: [
            'The consumer project uses a Tailwind version that lacks a theme namespace used by the linked package tokens.',
        ],
        fix: 'Upgrade tailwindcss in the consumer project so it supports every theme namespace required by the linked package.',
        guide: 'docs/guides/tokens-and-themes.md#linked-package-themes',
        reserved:
            'Reserved in the TX160x package linking range; consumer namespace checks report TX1251 or TX1602',
    },

    TX1604: {
        code: 'TX1604',
        title: 'Missing custom variant',
        summary:
            'A linked package uses a custom variant that is not defined in the consumer entry CSS or configuration.',
        causes: [
            'A component in a linked package was styled with a custom variant (@custom-variant) that the application CSS entry does not declare.',
        ],
        fix: 'Define the custom variant in your application CSS entry so your Tailwind build can compile the package styles.',
        reserved:
            'Reserved in the TX160x package linking range; consumer variant checks report TX1602',
    },

    TX1605: {
        code: 'TX1605',
        title: 'Linked package key mismatch',
        summary:
            'A class in a linked shard has a different authoring key in the consumer Tailwind state from the key the package records.',
        causes: [
            'The producer and consumer stylesheets give a utility different CSS property effects, so it no longer belongs to the recorded key.',
        ],
        fix: 'Make the utility definitions in the producer and consumer agree, then rebuild the linked package. Check the class and keys named in the diagnostic; do not edit authenticated shards by hand.',
    },

    TX1606: {
        code: 'TX1606',
        title: 'Package trust policy rejection',
        summary:
            'A linked package was rejected by the consumer trust policy in tx.config.ts.',
        causes: [
            'A package was added to packages in tx.config.ts without also adding its name to trust.packageAllowlist (when trust.packages is "allow-listed-packages", the default).',
            'trust.packages is "allow-signed-packages" and the package is unsigned, uses an untrusted keyId, or fails Ed25519 signature verification.',
            'trust.packages is "adapter-only" and a class of the package uses a utility your project registers itself (an @utility, a plugin or a config).',
        ],
        fix: 'Add the package name to trust.packageAllowlist in tx.config.ts, or configure the matching public key under trust.packageSigningKeys when using signed packages.',
        example: {
            wrong: `export default defineConfig({\n  entries: { app: { css: './src/styles.css', include: ['./src/**/*.{ts,tsx}'] } },\n  packages: ['@acme/ui'],\n})`,
            right: `export default defineConfig({\n  entries: { app: { css: './src/styles.css', include: ['./src/**/*.{ts,tsx}'] } },\n  packages: ['@acme/ui'],\n  trust: { packageAllowlist: ['@acme/ui'] },\n})`,
        },
        guide: 'docs/guides/tokens-and-themes.md#linked-package-themes',
    },

    TX1607: {
        code: 'TX1607',
        title: 'Package token namespace collision',
        summary:
            'A token in a linked package maps to the same Tailwind CSS variable as a token in your application or another linked package.',
        causes: [
            'Both the consumer entry (or another linked package) and a linked package define a token that compiles to the same variable (such as --color-brand).',
        ],
        fix: 'Rename the colliding token in your application Token Contract, or re-theme the library token contract with tx.createTheme(tx.packageTokens(...), ...) instead of redeclaring the same token path.',
        guide: 'docs/guides/tokens-and-themes.md#linked-package-themes',
    },

    TX1608: {
        code: 'TX1608',
        title: 'Package root theme conflict',
        summary:
            'An entry defines no root Theme Family of its own and links two or more packages that each offer a root Theme Family.',
        causes: [
            'Two linked packages both export a root Theme Family and the consumer entry has no local tx.createTheme() to own the root mode selector.',
        ],
        fix: 'Define a local root Theme Family in the consumer entry with tx.createTheme(), or set theme in the entry config to select which root Theme Family owns the entry.',
        guide: 'docs/guides/tokens-and-themes.md#linked-package-themes',
    },

    TX1609: {
        code: 'TX1609',
        title: 'Package Style Contract manifest mismatch',
        summary:
            'A linked package Style Contract or Token Contract sidecar failed integrity checks, collided on public name, or listed a key the consumer entry does not have.',
        causes: [
            'Two linked packages declare a Style Contract with the same public name.',
            'A package sidecar file was modified or out of sync with its package manifest.',
        ],
        fix: 'Reinstall or rebuild the linked package so all sidecars match its manifest, and give Style Contracts globally unique public names such as "@scope/pkg/Component.xstyle".',
        guide: 'docs/guides/styling.md#style-contracts',
    },

    TX1610: {
        code: 'TX1610',
        title: 'Linked package selects no module',
        summary:
            'A package is configured in packages for an entry, but no source file in the entry imports from it, so none of its component CSS ships.',
        causes: [
            'The entry only reaches the linked package indirectly through a wrapper package that is not itself a linked TX package.',
            'The package is no longer used by the entry sources, or the entry only uses the package tokens and themes.',
        ],
        fix: 'If the entry reaches the package through another library, add import "<package>" to one of the entry source files to include the whole package; if the entry only uses its tokens or themes, no action is needed; otherwise remove the package from packages.',
        guide: 'docs/guides/tokens-and-themes.md#linked-package-themes',
    },

    TX1611: {
        code: 'TX1611',
        title: 'Committed package publication lock not released',
        summary:
            'The package publication committed successfully, but TX could not release its publisher lock. The committed package remains usable; the marker prevents another publisher from entering.',
        causes: [
            'The output directory became unwritable before TX could remove its .tx-publish.lock directory.',
            'The filesystem refused the release of a publisher lock after the package transaction completed.',
        ],
        fix: 'Restore the output directory permissions, stop all publishers of that directory, and remove its .tx-publish.lock directory before publishing again.',
        guide: 'docs/reference/packages.md',
    },

    TX1701: {
        code: 'TX1701',
        title: 'Entry handle mismatch',
        summary:
            'A style handle, dynamic variable, or Token Contract belonging to one entry was used or linked in another entry.',
        causes: [
            'A module in entry A composed or linked a style handle, variable, or Token Contract created for entry B.',
        ],
        fix: 'Keep style handles, dynamic variables, and Token Contracts within their owning entry, or move shared styles into a linked package.',
    },

    TX1702: {
        code: 'TX1702',
        title: 'Reserved entry schema diagnostic',
        summary:
            'This code is reserved; current package integrity failures report TX1601 or TX1602.',
        causes: [],
        fix: 'Follow the package diagnostic reported by the build. Custom tooling uses @tailwind-x/core/session.',
        reserved: 'Reserved; current sessions do not emit this code',
    },

    TX1703: {
        code: 'TX1703',
        title: 'Non-deterministic dictionary construction',
        summary:
            'Two dynamic variables or style handles collided on the same generated CSS custom property or handle ID, a source resolved outside the project root, or link evidence was inconsistent.',
        causes: [
            'Two tx.css.variable() declarations in the same entry (or across linked packages) used the same name for different stable variable keys, producing the same --tx-<namespace>-<name> CSS custom property.',
            'A source, theme, or Style Contract file resolved outside the project root directory.',
            'Internal link or transform evidence contained duplicate or out-of-order dictionary entries.',
        ],
        fix: 'Give each tx.css.variable() in an entry a distinct name, and keep all entry source, theme, and contract files inside the project root.',
        example: {
            wrong: `const a = tx.css.variable('width', { name: 'bar-size' })\nconst b = tx.css.variable('height', { name: 'bar-size' })`,
            right: `const a = tx.css.variable('width', { name: 'bar-width' })\nconst b = tx.css.variable('height', { name: 'bar-height' })`,
        },
        guide: 'docs/guides/styling.md#dynamic-values',
    },

    TX1704: {
        code: 'TX1704',
        title: 'Reserved publication diagnostic',
        summary:
            'This code is reserved; current output containment and transaction failures report TX0004.',
        causes: [],
        fix: 'Follow the path and recovery advice in TX0004; regenerate declarations with tx prepare when needed.',
        reserved: 'Reserved; current publication does not emit this code',
        guide: 'docs/guides/integrations.md#generated-project-environment',
    },

    TX1705: {
        code: 'TX1705',
        title: 'Cross-entry static dependency',
        summary:
            "A source file mixed TX bindings from more than one entry, required different transforms across entries, or created a theme override of a Theme Family that is not its entry's root family (one from another entry, or one created with { root: false }).",
        causes: [
            'A single file imported both "@tailwind-x/core" and "@tailwind-x/core/entries/<id>" (or two different entry subpaths).',
            'A module matched by two entries uses entry-specific TX bindings that require different compiled JavaScript outputs.',
            'tx.createThemeOverride() targeted a Theme Family or Token Contract from another entry.',
            'tx.createThemeOverride() targeted a Theme Family of the same entry created with { root: false }: an override is a subset of the root contract, so it targets the root family.',
        ],
        fix: "Ensure each source module imports TX bindings from a single entry only, and narrow each entry include/exclude pattern in tx.config.ts so entry-specific modules do not overlap. Override only the entry's root Theme Family, or make the family you override the root.",
        example: {
            wrong: `import { tx } from '@tailwind-x/core'\nimport { tx as adminTx } from '@tailwind-x/core/entries/admin'`,
            right: `import { tx as adminTx } from '@tailwind-x/core/entries/admin'`,
        },
        guide: 'docs/guides/integrations.md#webpack',
    },

    TX1706: {
        code: 'TX1706',
        title: 'Theme manifest digest mismatch',
        summary:
            'The resolved Tailwind state, a Theme Family, or a Theme Override is out of sync with the entry Token Contract or Theme Projection manifest.',
        causes: [
            'Multiple Theme Families targeted the same Token Contract during projection, or duplicate Theme Overrides shared an ID.',
            'A linked package theme payload or cached theme manifest failed digest validation against its Token Contract.',
        ],
        fix: 'Ensure each Token Contract has at most one complete Theme Family per entry and run a clean tx prepare or tx build.',
        guide: 'docs/guides/tokens-and-themes.md#generated-projection',
    },

    TX1904: {
        code: 'TX1904',
        title: 'Reserved producer-version diagnostic',
        summary:
            'Linked package classes are validated against the consumer Tailwind state; a producer version difference alone emits no warning.',
        causes: [],
        fix: 'No action is needed for a producer version difference. Follow TX1602 or TX1605 if consumer validation fails.',
        reserved: 'Reserved; linked packages emit no producer-version warning',
        guide: 'docs/guides/tokens-and-themes.md#linked-package-themes',
    },

    TX1905: {
        code: 'TX1905',
        title: 'Publish CSS digest mismatch',
        summary:
            'During tx package (its precompiled target), an entry CSS digest changed or per-module CSS sharding mutated a foundation CSS rule instead of only adding rules.',
        causes: [
            "The package entry CSS writes a rule in @layer utilities, which ships in foundation.css, and a module utility comes before it in Tailwind's order. Module CSS can only follow foundation.css, where it would win over that rule instead of losing to it.",
            'Adding module candidates changed or removed a rule already present in foundation.css, so the module CSS cannot be emitted as a purely additive shard.',
        ],
        fix: 'Write the rule as an @utility and use its class in the module that needs it; the class then ships in that module CSS. Re-run tx package.',
        guide: 'docs/guides/integrations.md#known-limitations',
    },

    TX1906: {
        code: 'TX1906',
        title: 'Package runtime dependency undeclared',
        summary:
            'tx package (its precompiled target) emitted modules that import @tailwind-x/runtime, but the package package.json does not declare @tailwind-x/runtime.',
        causes: [
            'One or more packaged modules use dynamic composition, dynamic recipes, or runtime CSS variables, and @tailwind-x/runtime is missing from dependencies and peerDependencies in package.json.',
        ],
        fix: 'Add "@tailwind-x/runtime" to dependencies or peerDependencies in the package package.json before running tx package.',
        example: {
            wrong: `{\n  "name": "@acme/ui",\n  "devDependencies": { "@tailwind-x/core": "^1.0.0" }\n}`,
            right: `{\n  "name": "@acme/ui",\n  "dependencies": { "@tailwind-x/runtime": "^1.0.0" },\n  "devDependencies": { "@tailwind-x/core": "^1.0.0" }\n}`,
        },
        guide: 'docs/guides/integrations.md#cli',
    },

    TX1908: {
        code: 'TX1908',
        title: 'Entry classes not packaged',
        summary:
            'tx package found classes the packaged entry lists in cssCandidates or @source inline() that no module of the package uses; the package does not ship them.',
        causes: [
            'A package ships the classes its modules use. The entry cssCandidates and its @source inline() classes belong to the application that builds the CSS entry, so neither the precompiled nor the linked package carries them.',
        ],
        fix: 'A package ships the classes its modules use: write them in a module of the package (a class string or a tx style). cssCandidates and @source inline() apply to the application that builds this CSS entry.',
        guide: 'docs/guides/integrations.md#known-limitations',
    },
} as const satisfies Readonly<Record<string, TxDiagnosticCatalogEntry>>
