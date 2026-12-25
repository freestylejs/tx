/** `@tailwind-x/eslint`, published as `@tailwind-x/core/eslint`: the plugin, its rules and its configs. */
import { createPlugin } from './plugin.ts'

export {
    analyzable,
    FrontendLintAnalysis,
    type LintAnalysis,
    type LintDiagnostic,
} from './lint_analysis.ts'
export { createPlugin, RULE_SPECS, type TxLintPlugin } from './plugin.ts'
export type { RuleSpec } from './rule.ts'

const plugin = createPlugin()

export const { rules, configs } = plugin
export default plugin
