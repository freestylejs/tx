/**
 * TypeScript 6's module resolution as the reference the resolver is compared with: the nearest `tsconfig.json` (with
 * its `extends` chain), `moduleResolution: "bundler"`, `allowJs`. A tsconfig that does not parse contributes nothing:
 * its aliases are unknown and relative imports resolve as without it.
 */
import ts from '@typescript/typescript6'
import path from 'node:path'

const parseHost: ts.ParseConfigFileHost = {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: () => undefined,
}

export function typeScriptResolution(
    specifier: string,
    importer: string
): string | null {
    const configPath = ts.findConfigFile(
        path.dirname(importer),
        ts.sys.fileExists
    )
    let options: ts.CompilerOptions = {
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
    }
    if (configPath) {
        const parsed = ts.getParsedCommandLineOfConfigFile(
            configPath,
            {},
            parseHost
        )
        const broken =
            !parsed ||
            parsed.errors.some(
                (error) =>
                    error.category === ts.DiagnosticCategory.Error &&
                    error.code !== 18003
            )
        if (!broken) options = parsed.options
    }
    const resolved = ts.resolveModuleName(
        specifier,
        importer,
        {
            ...options,
            moduleResolution: ts.ModuleResolutionKind.Bundler,
            allowJs: true,
        },
        ts.sys
    )
    return resolved.resolvedModule?.resolvedFileName ?? null
}
