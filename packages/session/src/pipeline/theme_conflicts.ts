import type {
    HostResults,
    NamespaceGroupRecord,
    ThemeConflicts,
    TxDiagnostic,
} from '@tailwind-x/model'

/**
 * The diagnostics of what an entry's stylesheets do against its theme projection, at the CSS that does it:
 * TX1257 for each `@theme` variable a token also declares (the projection, appended last, would win silently), TX1268
 * (informational) for a `@custom-variant dark` the root theme's mode condition replaces.
 */
export function conflictDiagnostics(
    entryId: string,
    conflicts: ThemeConflicts
): TxDiagnostic[] {
    const out: TxDiagnostic[] = conflicts.duplicates.map(
        ({ variable, file, line, column }) => ({
            code: 'TX1257',
            message: `${variable} is declared by your CSS @theme and by a token of tx.defineTokens(): the token's value would replace yours without a word.`,
            entryId,
            location: { file, line, column },
            suggestedResolution:
                'Keep each token in one place: remove the variable from the CSS @theme block and assign its value in tx.createTheme(), or remove the token.',
            details: { variable },
        })
    )
    const dark = conflicts.darkVariant
    if (dark !== null)
        out.push({
            code: 'TX1268',
            message:
                "@custom-variant dark is replaced by the root theme's mode condition: dark: follows data-tx-mode.",
            entryId,
            location: { file: dark.file, line: dark.line, column: dark.column },
            suggestedResolution:
                'Remove @custom-variant dark from the CSS and choose the mode with appTheme.attrs("dark" | "light" | "system").',
        })
    return out
}

/**
 * TX1407: a project utility root that requests other theme namespaces with the projection than without
 * it, so a token would reach classes the entry does not have.
 */
export function namespaceDiagnostics(
    entryId: string,
    changes: HostResults['level2']['namespaceChanges']
): TxDiagnostic[] {
    return changes.map(({ root, composed, environment }) => ({
        code: 'TX1407',
        message: `The utility "${root}" requests ${groups(composed)} with the token projection and ${groups(environment)} without it, so a token would reach classes this entry does not have.`,
        entryId,
        suggestedResolution:
            'Check @theme variable prefixes and @utility definitions in your CSS entry, then run tx prepare or tx build again.',
        details: { root },
    }))
}

const groups = (list: readonly NamespaceGroupRecord[]): string =>
    list.length === 0
        ? 'no theme namespace'
        : list
              .map((group) => [...group.values, ...group.modifiers].join(', '))
              .join('; ')
