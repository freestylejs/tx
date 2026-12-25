/**
 * One rule factory: a rule is the set of TX codes it owns. It reports each of the file's frontend diagnostics with one of
 * those codes, at the diagnostic's range, as `<code>: <message>`, the words `tx build` prints for the same file.
 */
import type { TxErrorCode } from '@tailwind-x/model'
import type { Rule } from 'eslint'
import type { LintAnalysis } from './lint_analysis.ts'

export interface RuleSpec {
    /** The TX codes this rule reports; a code belongs to exactly one rule. */
    readonly codes: readonly TxErrorCode[]
    readonly description: string
}

const DIAGNOSTICS_GUIDE =
    'https://github.com/freestylejs/tx/blob/main/docs/reference/diagnostics.md'

/** The rule reporting `spec.codes` from `analysis`, once per file, when ESLint reaches the program. */
export function txRule(
    spec: RuleSpec,
    analysis: LintAnalysis
): Rule.RuleModule {
    const owned = new Set<string>(spec.codes)
    return {
        meta: {
            type: 'problem',
            docs: { description: spec.description, url: DIAGNOSTICS_GUIDE },
            schema: [],
            messages: { tx: '{{text}}' },
        },
        create(context) {
            return {
                Program() {
                    const { text } = context.sourceCode
                    for (const diagnostic of analysis.diagnostics(
                        context.filename,
                        text
                    )) {
                        if (!owned.has(diagnostic.code)) continue
                        context.report({
                            loc: {
                                start: context.sourceCode.getLocFromIndex(
                                    diagnostic.start
                                ),
                                end: context.sourceCode.getLocFromIndex(
                                    diagnostic.end
                                ),
                            },
                            messageId: 'tx',
                            data: {
                                text: `${diagnostic.code}: ${diagnostic.message}`,
                            },
                        })
                    }
                },
            }
        },
    }
}
