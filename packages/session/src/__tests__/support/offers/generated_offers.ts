/**
 * What a prepared project's generated types offer, as TypeScript itself expands them: each key's exact class literals,
 * the `$` aliases, and whether a spelling is assignable under a key.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from '@typescript/typescript6'

const FACADE = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../../core/src/index.ts'
)

export interface Offers {
    /** Each key's exact literals. */
    readonly byKey: ReadonlyMap<string, ReadonlySet<string>>
    /** The `$` aliases. */
    readonly aliases: ReadonlySet<string>
    /** Whether the types take `spelling` under `key`, exactly or through an open form. */
    accepts(key: string, spelling: string): boolean
}

const EXPANDED = 'tx-offers.ts'

const EXPANSION = `import type { GeneratedSchema } from './.tx/types/app/schema.js'
export type Style = GeneratedSchema['Properties'] & { utilities?: GeneratedSchema['UnclassifiedUtilities'] }
export type Variants = GeneratedSchema['KnownVariants']
`

const OPTIONS: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    types: [],
    paths: {
        '@tailwind-x/core': [FACADE],
        '@tailwind-x/core/internal': [
            path.join(path.dirname(FACADE), 'internal.ts'),
        ],
    },
}

function exactLiterals(type: ts.Type, out: Set<string>): void {
    if (type.isStringLiteral()) out.add(type.value)
    else if (type.isUnion())
        for (const member of type.types) exactLiterals(member, out)
}

/** The offers of the types prepared under `root`. */
export function generatedOffers(root: string): Offers {
    const file = path.join(root, EXPANDED)
    fs.writeFileSync(file, EXPANSION)
    const program = ts.createProgram([file], OPTIONS)
    const checker = program.getTypeChecker()
    const source = program.getSourceFile(file)
    if (source === undefined) throw new Error(`${file} is not in its program`)
    const unresolved = program
        .getSemanticDiagnostics(source)
        .map((diagnostic) =>
            ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
        )
    if (unresolved.length > 0)
        throw new Error(
            `the generated types do not load: ${unresolved.join('; ')}`
        )
    const named = (name: string): ts.TypeAliasDeclaration => {
        const found = source.statements.find(
            (statement) =>
                ts.isTypeAliasDeclaration(statement) &&
                statement.name.text === name
        )
        if (found === undefined || !ts.isTypeAliasDeclaration(found))
            throw new Error(`${EXPANDED} has no type ${name}`)
        return found
    }
    const style = named('Style')
    const types = new Map(
        checker
            .getPropertiesOfType(checker.getTypeAtLocation(style))
            .map((property) => [
                property.name,
                checker.getTypeOfSymbolAtLocation(property, style),
            ])
    )
    const byKey = new Map<string, Set<string>>()
    for (const [key, type] of types) {
        const literals = new Set<string>()
        exactLiterals(type, literals)
        byKey.set(key, literals)
    }
    const aliases = new Set(
        checker
            .getPropertiesOfType(checker.getTypeAtLocation(named('Variants')))
            .map((property) => property.name)
    )
    return {
        byKey,
        aliases,
        accepts: (key, spelling) => {
            const type = types.get(key)
            return (
                type !== undefined &&
                checker.isTypeAssignableTo(
                    checker.getStringLiteralType(spelling),
                    type
                )
            )
        },
    }
}
