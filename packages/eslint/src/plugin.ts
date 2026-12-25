/**
 * `@tailwind-x/core/eslint` (docs/reference/public-api.md, `./eslint`): three rules over the frontend's analysis, and the
 * flat recommended config. Each rule owns TX codes the build reports for the same file.
 */
import type { ESLint, Linter, Rule } from 'eslint'
import { FrontendLintAnalysis, type LintAnalysis } from './lint_analysis.ts'
import { type RuleSpec, txRule } from './rule.ts'

/** The rules by name, and the TX codes each owns. */
export const RULE_SPECS: Readonly<Record<string, RuleSpec>> = {
    'no-method-extraction': {
        codes: ['TX1006'],
        description:
            'tx is used only as tx.<method>(...): not extracted, stored, passed, re-exported, or imported as a default or namespace (TX1006).',
    },
    'no-dynamic-access': {
        codes: ['TX1004'],
        description:
            'tx methods and style keys are named statically: no computed tx[name], and a computed style key is a tx.condition() (TX1004).',
    },
    'module-scope-markers': {
        codes: ['TX1003'],
        description:
            'A tx declaration (tx.style, tx.create, tx.condition, ...) is the initializer of a top-level const (TX1003).',
    },
}

/** The plugin, typed by ESLint's own types so `eslint.config.ts` accepts its configs as they are. */
export interface TxLintPlugin extends ESLint.Plugin {
    readonly meta: { readonly name: string }
    readonly rules: Readonly<Record<string, Rule.RuleModule>>
    readonly configs: {
        /** Flat config: `export default [txLint.configs.recommended]`. */
        readonly recommended: Linter.Config
    }
}

/** The plugin over `analysis` (the frontend's by default; a test passes its own). */
export function createPlugin(
    analysis: LintAnalysis = new FrontendLintAnalysis()
): TxLintPlugin {
    const rules = Object.freeze(
        Object.fromEntries(
            Object.entries(RULE_SPECS).map(([name, spec]) => [
                name,
                txRule(spec, analysis),
            ])
        )
    )
    const enabled = Object.freeze(
        Object.fromEntries(
            Object.keys(RULE_SPECS).map((name) => [
                `tailwind-x/${name}`,
                'error' as const,
            ])
        )
    )
    // The flat config names the plugin object itself, so the configs are filled once the plugin exists.
    const configs = {} as {
        -readonly [
            Name in keyof TxLintPlugin['configs']
        ]: TxLintPlugin['configs'][Name]
    }
    const plugin: TxLintPlugin = Object.freeze({
        meta: { name: 'tailwind-x' },
        rules,
        configs,
    })
    configs.recommended = {
        plugins: { 'tailwind-x': plugin },
        rules: enabled,
    }
    Object.freeze(configs)
    return plugin
}
