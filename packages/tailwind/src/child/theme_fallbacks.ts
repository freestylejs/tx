import { parse, type Root } from 'postcss'
import valueParser from 'postcss-value-parser'
import { compareUtf8, type ThemeCss } from '@tailwind-x/model'

/** Defaults observed in the full foundation, without replacing variables a consumer or a runtime mode defines. */
export class ThemeFallbacks {
    readonly #values = new Map<string, string>()
    readonly #tokens = new Set<string>()

    constructor(foundation: string, theme: ThemeCss | null) {
        parse(foundation).walkRules((rule) => {
            const selectors = rule.selector
                .split(',')
                .map((selector) => selector.trim())
            if (
                !selectors.includes(':root') ||
                selectors.some(
                    (selector) => selector !== ':root' && selector !== ':host'
                )
            )
                return
            let parent = rule.parent
            while (parent?.type === 'atrule' && parent.name === 'layer')
                parent = parent.parent
            if (parent?.type !== 'root') return
            rule.walkDecls((declaration) => {
                if (declaration.prop.startsWith('--'))
                    this.#values.set(declaration.prop, declaration.value)
            })
        })
        if (theme !== null)
            for (const css of [theme.tailwind, theme.values])
                parse(css).walkDecls((declaration) => {
                    if (declaration.prop.startsWith('--'))
                        this.#tokens.add(declaration.prop)
                })
    }

    rewrite(root: Root): string[] {
        const reads = new Set<string>()
        const rewrite = (value: string) => {
            const rewritten = this.#fallbacks(value, new Set())
            valueParser(rewritten).walk((node) => {
                if (node.type !== 'function' || node.value !== 'var') return
                const name = node.nodes.find(
                    (part) => part.type !== 'space' && part.type !== 'comment'
                )?.value
                if (name !== undefined && this.#tokens.has(name))
                    reads.add(name)
            })
            return rewritten
        }
        root.walkDecls((declaration) => {
            declaration.value = rewrite(declaration.value)
        })
        root.walkAtRules((rule) => {
            rule.params = rewrite(rule.params)
        })
        return [...reads].sort(compareUtf8)
    }

    #fallbacks(value: string, seen: ReadonlySet<string>): string {
        const parsed = valueParser(value)
        parsed.walk((node) => {
            if (node.type !== 'function' || node.value !== 'var') return
            const name = node.nodes.find(
                (part) => part.type !== 'space' && part.type !== 'comment'
            )?.value
            if (
                name === undefined ||
                this.#tokens.has(name) ||
                seen.has(name) ||
                node.nodes.some(
                    (part) => part.type === 'div' && part.value === ','
                )
            )
                return
            const fallback = this.#values.get(name)
            if (fallback === undefined) return
            node.nodes.push(
                ...valueParser(
                    `, ${this.#fallbacks(fallback, new Set([...seen, name]))}`
                ).nodes
            )
            return false
        })
        return parsed.toString()
    }
}
