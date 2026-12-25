import type { AstNode } from '../ast.ts'
import type { EmbeddedFile } from '../embedded/embedded_file.ts'
import type { ParsedModule, SourceParser, SyntaxIssue } from '../parser.ts'
import type { SourceText } from '../source_text.ts'

interface FileProgram {
    readonly ok: true
    readonly program: AstNode
    readonly comments: ParsedModule['comments']
    readonly instanceStatements?: ReadonlySet<AstNode>
}
interface FileFailure {
    readonly ok: false
    readonly issues: readonly SyntaxIssue[]
}

/** A file-wide traversal index over separately parsed scripts, with their lexical region identities intact. */
export function parseFileProgram(
    parser: SourceParser,
    fileName: string,
    source: SourceText,
    embedded: EmbeddedFile | null
): FileProgram | FileFailure {
    if (!embedded) return parser.parse(fileName, source)
    const body: AstNode[] = []
    const comments: ParsedModule['comments'][number][] = []
    const issues: SyntaxIssue[] = []
    const instanceStatements = new Set<AstNode>()
    for (const script of embedded.scripts()) {
        const parsed = parser.parse(script.parseName, script.source)
        if (!parsed.ok) {
            issues.push(...parsed.issues)
            continue
        }
        comments.push(...parsed.comments)
        for (const statement of parsed.program.body) {
            body.push(statement)
            // Vue and Svelte hoist ESM imports. Other instance statements can see module bindings,
            // but their declarations belong to the component and cannot escape to the module.
            if (
                !script.region.moduleLevel &&
                statement.type !== 'ImportDeclaration' &&
                statement.type !== 'TSImportEqualsDeclaration'
            )
                instanceStatements.add(statement)
        }
    }
    if (issues.length > 0) return { ok: false, issues }
    const program = { type: 'Program', start: 0, end: source.length, body }
    return { ok: true, program, comments, instanceStatements }
}
