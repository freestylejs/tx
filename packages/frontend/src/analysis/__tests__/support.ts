import { ModuleAnalyzer } from '../module_analyzer.ts'
import type { ModuleAnalysis, Range, TxCall } from '../module_analysis.ts'

export const FACADE = "import { tx } from '@tailwind-x/core'\n"

/** A fresh analysis (no memo) of `text` as `fileName`. */
export function analyze(text: string, fileName = 'module.tsx'): ModuleAnalysis {
    return new ModuleAnalyzer({ capacity: 0 }).analyze(fileName, text)
}

/** `code message` of each diagnostic, in order. */
export function problems(analysis: ModuleAnalysis): readonly string[] {
    return analysis.diagnostics.map(
        (diagnostic) => `${diagnostic.code} ${diagnostic.message}`
    )
}

export function codes(analysis: ModuleAnalysis): readonly string[] {
    return analysis.diagnostics.map((diagnostic) => diagnostic.code)
}

export const slice = (text: string, range: Range): string =>
    text.slice(range[0], range[1])

export function callOf<Method extends TxCall['method']>(
    analysis: ModuleAnalysis,
    id: number,
    method: Method
): TxCall & { readonly method: Method } {
    const call = analysis.calls[id]
    if (call?.method !== method)
        throw new Error(
            `call ${id} is ${call?.method ?? 'missing'}, not ${method}`
        )
    return call as TxCall & { readonly method: Method }
}

/** Every range an analysis carries, with the place it came from. */
export function rangesOf(
    value: unknown,
    at = '$'
): readonly { at: string; range: Range }[] {
    const found: { at: string; range: Range }[] = []
    const visit = (item: unknown, path: string): void => {
        if (Array.isArray(item)) {
            if (
                path.endsWith('.range') ||
                path.endsWith('Range') ||
                path.endsWith('.test')
            ) {
                found.push({ at: path, range: item as unknown as Range })
                return
            }
            item.forEach((element, index) =>
                visit(element, `${path}[${index}]`)
            )
        } else if (typeof item === 'object' && item !== null) {
            for (const [key, element] of Object.entries(item))
                visit(element, `${path}.${key}`)
        }
    }
    visit(value, at)
    return found
}
