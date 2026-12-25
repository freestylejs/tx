import { child, type AstNode } from '../ast.ts'

/** Statement kinds that contribute module-static bindings when they appear at the top level. */
const MODULE_DECLARATIONS: ReadonlySet<string> = new Set([
    'VariableDeclaration',
    'FunctionDeclaration',
    'TSDeclareFunction',
    'ClassDeclaration',
    'TSEnumDeclaration',
    'TSModuleDeclaration',
    'ImportDeclaration',
    'TSImportEqualsDeclaration',
])

/** TypeScript's rule: a lower-case first letter or a dash makes a JSX tag intrinsic. */
export function isIntrinsicJsxName(name: string): boolean {
    const code = name.charCodeAt(0)
    return (code >= 0x61 && code <= 0x7a) || name.includes('-')
}

export function sameSpan(
    left: AstNode | undefined,
    right: AstNode | undefined
): boolean {
    return (
        left !== undefined &&
        right !== undefined &&
        left.start === right.start &&
        left.end === right.end
    )
}

/** The declaration of a top-level statement whose names are module-static bindings, unwrapping `export`. */
export function moduleDeclarationOf(statement: AstNode): AstNode | undefined {
    let declaration: AstNode | undefined = statement
    if (
        statement.type === 'ExportNamedDeclaration' ||
        statement.type === 'ExportDefaultDeclaration'
    ) {
        declaration = child(statement, 'declaration')
    }
    return declaration && MODULE_DECLARATIONS.has(declaration.type)
        ? declaration
        : undefined
}

/** The offset of the first character at or after `offset` that is neither whitespace nor inside a comment. */
export function skipTrivia(text: string, offset: number): number {
    let index = offset
    while (index < text.length) {
        if (/\s/u.test(text[index]!)) index += 1
        else if (text.startsWith('//', index))
            index =
                text.indexOf('\n', index) === -1
                    ? text.length
                    : text.indexOf('\n', index)
        else if (text.startsWith('/*', index))
            index =
                text.indexOf('*/', index) === -1
                    ? text.length
                    : text.indexOf('*/', index) + 2
        else break
    }
    return index
}
