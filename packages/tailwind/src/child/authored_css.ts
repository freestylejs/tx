import fs from 'node:fs'
import path from 'node:path'
import { parse, type Container } from 'postcss'
import type { ThemeCss } from '@tailwind-x/model'
import type { TwLibrary, TwLoadHooks } from './design_system.ts'
import { ThemeFallbacks } from './theme_fallbacks.ts'

const DEFINITIONS = new Set([
    'import',
    'custom-variant',
    'utility',
    'plugin',
    'config',
    'source',
])

/** A fresh compile of the original stylesheet graph, with only generated sources reduced to definitions. */
export class AuthoredCss {
    readonly #library: TwLibrary
    readonly #hooks: TwLoadHooks
    readonly #provider: string

    constructor(library: TwLibrary, hooks: TwLoadHooks, provider: string) {
        this.#library = library
        this.#hooks = hooks
        this.#provider = provider
    }

    async build(
        base: string,
        theme: ThemeCss | null,
        foundation: string
    ): Promise<{ css: string; tokenReads: string[] }> {
        const hooks: TwLoadHooks = {
            ...this.#hooks,
            loadStylesheet: async (id, from) => {
                const sheet = await this.#hooks.loadStylesheet(id, from)
                const relative = path.relative(
                    this.#provider,
                    fs.realpathSync(sheet.path)
                )
                const generated =
                    relative === '' ||
                    (!relative.startsWith('..') && !path.isAbsolute(relative))
                return {
                    ...sheet,
                    content: definitions(sheet.content, generated),
                }
            },
        }
        const projection =
            theme === null
                ? ''
                : `${definitions(theme.tailwind, true)}\n${definitions(theme.values, true)}`
        const compiler = await this.#library.compile(
            `${definitions(base, false)}\n${projection}`,
            hooks
        )
        const root = parse(compiler.build([]))
        root.walkComments((node) => {
            node.remove()
        })
        const fallbacks = new ThemeFallbacks(foundation, theme)
        const tokenReads = fallbacks.rewrite(root)
        const hasRules = root.nodes.some(
            (node) =>
                node.type === 'rule' ||
                (node.type === 'atrule' &&
                    ((node.nodes !== undefined && node.nodes.length > 0) ||
                        (node.nodes === undefined && node.name !== 'layer')))
        )
        return {
            css: hasRules ? `${root.toString().trim()}\n` : '',
            tokenReads,
        }
    }
}

function definitions(css: string, generated: boolean): string {
    const root = parse(css)
    root.walkAtRules('source', (node) => {
        if (/^inline\s*\(/u.test(node.params)) node.remove()
    })
    root.walkAtRules('theme', (node) => {
        const flags = new Set(node.params.split(/\s+/u).filter(Boolean))
        flags.add('inline')
        flags.add('reference')
        node.params = [...flags].join(' ')
    })
    if (generated) keepDefinitions(root)
    return root.toString()
}

function keepDefinitions(root: Container): void {
    root.each((node) => {
        if (
            node.type === 'atrule' &&
            node.name === 'theme' &&
            node.nodes !== undefined
        ) {
            node.each((child) => {
                if (child.type !== 'decl') child.remove()
            })
            return
        }
        if (
            node.type === 'atrule' &&
            node.name === 'layer' &&
            node.nodes !== undefined
        ) {
            keepDefinitions(node)
            if (node.nodes.length > 0) return
        }
        if (
            node.type === 'atrule' &&
            (node.name === 'theme' ||
                DEFINITIONS.has(node.name) ||
                (node.name === 'layer' && node.nodes === undefined))
        )
            return
        node.remove()
    })
}
