/**
 * The TypeScript 6 binder as the oracle of the three binding questions: one source, no lib, no resolution, `checker.getSymbolAtLocation` identity, the
 * shorthand-value rule, and the module symbols of the top-level statements.
 *
 * One refinement: the local name of `export { a }` (no module specifier) is asked through
 * `getExportSpecifierLocalTargetSymbol`, the binding it exports, because `getSymbolAtLocation` answers the export
 * specifier's own alias there.
 */
import ts from '@typescript/typescript6'

export interface OracleIdentifier {
    readonly start: number
    readonly end: number
    readonly name: string
    readonly symbol: ts.Symbol | undefined
    readonly hasBinding: boolean
    readonly isModuleBinding: boolean
    /** The syntax kind of the identifier's parent, for reports. */
    readonly parentKind: string
}

export interface OracleResult {
    readonly syntaxErrors: readonly string[]
    readonly identifiers: readonly OracleIdentifier[]
}

export function scriptKindOf(fileName: string): ts.ScriptKind {
    if (fileName.endsWith('.tsx')) return ts.ScriptKind.TSX
    if (fileName.endsWith('.jsx')) return ts.ScriptKind.JSX
    if (/\.[cm]?js$/u.test(fileName)) return ts.ScriptKind.JS
    return ts.ScriptKind.TS
}

export function parseWithTypeScript(
    fileName: string,
    text: string
): ts.SourceFile {
    return ts.createSourceFile(
        fileName,
        text,
        ts.ScriptTarget.Latest,
        true,
        scriptKindOf(fileName)
    )
}

function programFor(source: ts.SourceFile): ts.Program {
    const sameFile = (candidate: string) => candidate === source.fileName
    const host: ts.CompilerHost = {
        getSourceFile: (candidate) =>
            sameFile(candidate) ? source : undefined,
        getDefaultLibFileName: () => '',
        writeFile: () => undefined,
        getCurrentDirectory: () => '/',
        getDirectories: () => [],
        fileExists: sameFile,
        readFile: (candidate) =>
            sameFile(candidate) ? source.text : undefined,
        getCanonicalFileName: (candidate) => candidate,
        useCaseSensitiveFileNames: () => true,
        getNewLine: () => '\n',
    }
    return ts.createProgram(
        [source.fileName],
        {
            noLib: true,
            noResolve: true,
            allowJs: true,
            types: [],
            target: ts.ScriptTarget.Latest,
        },
        host
    )
}

/**
 * The grammar errors TypeScript reports at check time (codes 1000–1999), which its parser defers: an empty
 * declaration list, `return` outside a function, an enum member without initializer, an unknown regular-expression flag.
 */
export function typeScriptGrammarErrors(
    fileName: string,
    text: string
): string[] {
    const program = programFor(parseWithTypeScript(fileName, text))
    return program
        .getSemanticDiagnostics()
        .filter(
            (diagnostic) => diagnostic.code >= 1000 && diagnostic.code < 2000
        )
        .map((diagnostic) => `TS${diagnostic.code}`)
}

/** The module bindings: the names of value and import statements at the top level. */
function moduleSymbols(
    source: ts.SourceFile,
    checker: ts.TypeChecker
): Set<ts.Symbol> {
    const symbols = new Set<ts.Symbol>()
    const add = (name: ts.BindingName): void => {
        if (ts.isIdentifier(name)) {
            const symbol = checker.getSymbolAtLocation(name)
            if (symbol) symbols.add(symbol)
            return
        }
        for (const element of name.elements)
            if (ts.isBindingElement(element)) add(element.name)
    }
    for (const statement of source.statements) {
        if (ts.isVariableStatement(statement)) {
            for (const declaration of statement.declarationList.declarations)
                add(declaration.name)
        } else if (ts.isImportDeclaration(statement)) {
            const clause = statement.importClause
            if (!clause || clause.isTypeOnly) continue
            if (clause.name) add(clause.name)
            const bindings = clause.namedBindings
            if (bindings && ts.isNamespaceImport(bindings)) add(bindings.name)
            else if (bindings)
                for (const binding of bindings.elements)
                    if (!binding.isTypeOnly) add(binding.name)
        } else if (
            (ts.isFunctionDeclaration(statement) ||
                ts.isClassDeclaration(statement) ||
                ts.isEnumDeclaration(statement)) &&
            statement.name
        ) {
            add(statement.name)
        } else if (
            ts.isModuleDeclaration(statement) &&
            ts.isIdentifier(statement.name)
        ) {
            add(statement.name)
        } else if (
            ts.isImportEqualsDeclaration(statement) &&
            !statement.isTypeOnly
        ) {
            add(statement.name)
        }
    }
    return symbols
}

function symbolOf(
    checker: ts.TypeChecker,
    identifier: ts.Identifier
): ts.Symbol | undefined {
    const parent = identifier.parent
    if (
        ts.isShorthandPropertyAssignment(parent) &&
        parent.name === identifier
    ) {
        return checker.getShorthandAssignmentValueSymbol(parent)
    }
    if (
        ts.isExportSpecifier(parent) &&
        (parent.propertyName ?? parent.name) === identifier &&
        !parent.parent.parent.moduleSpecifier
    ) {
        return checker.getExportSpecifierLocalTargetSymbol(parent)
    }
    return checker.getSymbolAtLocation(identifier)
}

/** TypeScript's answers for every identifier of `text`, or its syntax errors. */
export function typeScriptAnswers(
    fileName: string,
    text: string
): OracleResult {
    const source = parseWithTypeScript(fileName, text)
    const checker = programFor(source).getTypeChecker()
    const diagnostics = (
        source as unknown as { parseDiagnostics: readonly ts.Diagnostic[] }
    ).parseDiagnostics
    const syntaxErrors = diagnostics.map((diagnostic) =>
        ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
    )
    const modules = moduleSymbols(source, checker)
    const identifiers: OracleIdentifier[] = []
    const visit = (node: ts.Node): void => {
        if (ts.isIdentifier(node)) {
            const symbol = symbolOf(checker, node)
            identifiers.push({
                start: node.getStart(source),
                end: node.end,
                name: node.text,
                symbol,
                hasBinding: (symbol?.declarations?.length ?? 0) > 0,
                isModuleBinding: symbol !== undefined && modules.has(symbol),
                parentKind: ts.SyntaxKind[node.parent.kind],
            })
        }
        ts.forEachChild(node, visit)
    }
    visit(source)
    return { syntaxErrors, identifiers }
}
