/** Test support: ESLint 9's own `Linter` over one file, with the plugin's recommended flat config. */
import { Linter } from 'eslint'
import vueParser from 'vue-eslint-parser'
import { createPlugin, type TxLintPlugin } from '../../plugin.ts'

export interface Reported {
    readonly rule: string | null
    readonly line: number
    readonly column: number
    readonly endLine: number | undefined
    readonly endColumn: number | undefined
    readonly message: string
}

const linter = new Linter({ configType: 'flat' })

/** ESLint's messages for `text` as `fileName`: JavaScript through espree, `.vue` through vue-eslint-parser. */
export function lint(
    fileName: string,
    text: string,
    plugin: TxLintPlugin = createPlugin()
): readonly Reported[] {
    const config = [
        { files: ['**/*.js', '**/*.mjs'], ...plugin.configs.recommended },
        {
            files: ['**/*.vue'],
            languageOptions: { parser: vueParser },
            ...plugin.configs.recommended,
        },
    ]
    return linter.verify(text, config, fileName).map((message) => ({
        rule: message.ruleId,
        line: message.line,
        column: message.column,
        endLine: message.endLine,
        endColumn: message.endColumn,
        message: message.message,
    }))
}

/** `<rule> <code> <line>:<column>` per message, for exact comparisons. */
export const brief = (reported: readonly Reported[]): string[] =>
    reported.map(
        (item) =>
            `${item.rule} ${item.message.slice(0, 6)} ${item.line}:${item.column}`
    )
