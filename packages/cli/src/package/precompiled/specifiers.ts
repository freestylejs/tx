import { parseSync } from 'oxc-parser'

/** A module request of a module, with the span of its string literal (quotes included). */
export interface ModuleRequest {
    readonly specifier: string
    readonly start: number
    readonly end: number
}

/** Every static import, re-export and literal `import()` request of a JavaScript module, in source order. */
export function moduleRequestsOf(
    fileName: string,
    code: string
): ModuleRequest[] {
    const parsed = parseSync(fileName, code, { sourceType: 'module' })
    const requests: ModuleRequest[] = []
    const add = (request: {
        readonly value?: string
        readonly start: number
        readonly end: number
    }) => {
        const literal = code.slice(request.start, request.end)
        const value =
            request.value ??
            (/^(['"]).*\1$/su.test(literal) ? literal.slice(1, -1) : undefined)
        if (value !== undefined)
            requests.push({
                specifier: value,
                start: request.start,
                end: request.end,
            })
    }
    for (const item of parsed.module.staticImports) add(item.moduleRequest)
    for (const item of parsed.module.staticExports)
        for (const entry of item.entries)
            if (entry.moduleRequest) add(entry.moduleRequest)
    for (const item of parsed.module.dynamicImports) add(item.moduleRequest)
    const seen = new Set<number>()
    return requests
        .filter(
            (request) => !seen.has(request.start) && seen.add(request.start)
        )
        .sort((left, right) => left.start - right.start)
}

/** The module with each request `rewrite` maps to a new specifier replaced, its quote kept. */
export function rewriteRequests(
    fileName: string,
    code: string,
    rewrite: (specifier: string) => string | null
): string {
    let out = ''
    let at = 0
    for (const request of moduleRequestsOf(fileName, code)) {
        const next = rewrite(request.specifier)
        if (next === null || next === request.specifier) continue
        const quote = code[request.start] === "'" ? "'" : '"'
        out += code.slice(at, request.start) + quote + next + quote
        at = request.end
    }
    return out + code.slice(at)
}

/**
 * Where a module's directive prologue (`'use client'`, `'use strict'`) ends: statements inserted at the top of a
 * module go after it, or the directives stop being directives.
 */
export function prologueEnd(fileName: string, code: string): number {
    const { program } = parseSync(fileName, code, { sourceType: 'module' })
    let end = 0
    for (const statement of program.body) {
        if (
            !('directive' in statement) ||
            typeof statement.directive !== 'string'
        )
            break
        end = statement.end
    }
    return end
}
