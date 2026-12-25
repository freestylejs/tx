// Starting projects. Each is a complete, small application that builds with
// `tx build` and `vite build` exactly as written; `boundary` fails on purpose
// to show a TX diagnostic and the transactional recovery that follows a fix.
import { composition, contracts, recipe, slots } from './components.ts'
import { themes, workspace } from './design.ts'
import { boundary, dynamic, hello, tokenless, variants } from './starters.ts'
import type { Template } from './types.ts'

export { API_EVIDENCE } from './api_evidence.ts'
export type { Template, TemplateProbe } from './types.ts'

export const TEMPLATES: readonly Template[] = [
    hello,
    workspace,
    variants,
    dynamic,
    recipe,
    slots,
    themes,
    contracts,
    composition,
    tokenless,
    boundary,
]

/** The template named `id`, or `undefined`: an id from outside (a shared link) is never defaulted. */
export function findTemplate(id: string): Template | undefined {
    return TEMPLATES.find((template) => template.id === id)
}

/** One file of a template; a template without it is a bug. */
export function fileOf(template: Template, file: string): string {
    const content = template.files[file]
    if (content === undefined)
        throw new Error(`template ${template.id} has no ${file}`)
    return content
}

/** A template of this repository, by an id the code itself names; an unknown id is a bug. */
export function templateById(id: string): Template {
    const template = findTemplate(id)
    if (template === undefined) throw new Error(`no template ${id}`)
    return template
}
