/// <reference lib="dom" />
/**
 * Chromium witnesses (architecture §11 I7): computed styles of elements under a stylesheet, read in a real browser. The
 * browser is an installed Chromium or Playwright headless shell, never downloaded here: `TX_CHROMIUM` names one,
 * else the newest headless shell (then Chromium) in Playwright's cache (`~/Library/Caches/ms-playwright` on macOS,
 * `~/.cache/ms-playwright` on Linux), else `CHROMIUM_BIN`.
 */
import { existsSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { type Browser, chromium, type Page } from 'playwright-core'

export interface WitnessElement {
    readonly id: string
    readonly className: string
    /** Inline custom properties, as `tx.props` returns them in `style`. */
    readonly style?: Readonly<Record<string, string | number>>
}

const inlineStyle = (style: WitnessElement['style']): string =>
    style === undefined
        ? ''
        : ` style="${Object.entries(style)
              .map(([name, value]) => `${name}: ${String(value)}`)
              .join('; ')
              .replaceAll('"', '&quot;')}"`

/** How a witness page is shown: its viewport, and the element the pointer rests on (its `:hover` state). */
export interface WitnessView {
    readonly viewport?: { readonly width: number; readonly height: number }
    /** The id of the element to hover. */
    readonly hover?: string
}

export type ComputedStyles = Readonly<
    Record<string, Readonly<Record<string, string>>>
>

/**
 * A whole witness page (theme witnesses): stylesheets in order, the attributes on `<html>` (as a theme's `attrs()`
 * returns them), the body's markup with ids on the elements to read, the emulated `prefers-color-scheme` (default
 * `light`) and the viewport width (default 1280; height 720).
 */
export interface WitnessPage {
    readonly stylesheets: readonly string[]
    readonly html?: Readonly<Record<string, string>>
    readonly body: string
    readonly colorScheme?: 'light' | 'dark'
    readonly width?: number
    /** The id of the element the pointer rests on (its `:hover` state), default none. */
    readonly hover?: string
}

/** How a visited page is shown: its viewport and the emulated `prefers-color-scheme` (default `light`). */
export interface VisitView {
    readonly viewport?: { readonly width: number; readonly height: number }
    readonly colorScheme?: 'light' | 'dark'
}

/** What a visit returns: the work's result and every error the page raised while it loaded and ran. */
export interface Visit<T> {
    readonly result: T
    /** Uncaught exceptions (`pageerror: …`) and console errors (`console: …`), in order. */
    readonly errors: readonly string[]
}

/** A rendered page: every element with an id, its computed `properties`; `<html>`'s `color-scheme`; the page's keyframes names. */
export interface RenderedPage {
    readonly styles: ComputedStyles
    readonly colorScheme: string
    readonly keyframes: readonly string[]
}

const attribute = (value: string): string =>
    value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')

const styleElement = (css: string): string =>
    `<style>${css.replaceAll('</style', '<\\/style')}</style>`

const revisionOf = (name: string) => Number(/-(\d+)$/u.exec(name)?.[1] ?? 0)

/** A headless shell's executable inside its install directory, per platform build. */
const HEADLESS_SHELLS = [
    'chrome-headless-shell-linux64/chrome-headless-shell',
    'chrome-linux/headless_shell',
    'chrome-headless-shell-mac-arm64/chrome-headless-shell',
    'chrome-headless-shell-mac-x64/chrome-headless-shell',
]

/** The browser executable to drive, or `null` when none is installed. */
export function chromiumExecutable(
    env: Readonly<Record<string, string | undefined>> = process.env,
    platform: NodeJS.Platform = process.platform
): string | null {
    if (env.TX_CHROMIUM && existsSync(env.TX_CHROMIUM)) return env.TX_CHROMIUM
    const cache = path.join(
        os.homedir(),
        platform === 'darwin'
            ? 'Library/Caches/ms-playwright'
            : '.cache/ms-playwright'
    )
    const installed = existsSync(cache) ? readdirSync(cache) : []
    const candidates = [
        ...installed
            .filter((name) => name.startsWith('chromium_headless_shell-'))
            .sort((a, b) => revisionOf(b) - revisionOf(a))
            .flatMap((name) =>
                HEADLESS_SHELLS.map((shell) => path.join(cache, name, shell))
            ),
        ...installed
            .filter((name) => name.startsWith('chromium-'))
            .sort((a, b) => revisionOf(b) - revisionOf(a))
            .map((name) => path.join(cache, name, 'chrome-linux64/chrome')),
        ...(env.CHROMIUM_BIN ? [env.CHROMIUM_BIN] : []),
    ]
    return candidates.find((file) => existsSync(file)) ?? null
}

export class ChromiumWitness {
    readonly #browser: Browser

    private constructor(browser: Browser) {
        this.#browser = browser
    }

    static async launch(): Promise<ChromiumWitness> {
        const executablePath = chromiumExecutable()
        if (executablePath === null)
            throw new Error(
                'no Chromium found: set TX_CHROMIUM, or install a Playwright headless shell'
            )
        return new ChromiumWitness(
            await chromium.launch({ executablePath, headless: true })
        )
    }

    /** The computed `properties` of each element, rendered under `css` alone, in `view` (default 1280 × 720, no hover). */
    async computed(
        css: string,
        elements: readonly WitnessElement[],
        properties: readonly string[],
        view: WitnessView = {}
    ): Promise<ComputedStyles> {
        const page = await this.#browser.newPage(
            view.viewport ? { viewport: view.viewport } : {}
        )
        try {
            await page.setContent(
                `<!doctype html><html><head>${styleElement(css)}</head><body>${elements
                    .map(
                        (element) =>
                            `<div id="${element.id}" class="${element.className}"${inlineStyle(element.style)}>x</div>`
                    )
                    .join('')}</body></html>`
            )
            if (view.hover !== undefined) await page.hover(`#${view.hover}`)
            return await page.evaluate(
                ({ ids, props }) =>
                    Object.fromEntries(
                        ids.map((id) => {
                            const style = getComputedStyle(
                                document.getElementById(id)!
                            )
                            return [
                                id,
                                Object.fromEntries(
                                    props.map((prop) => [
                                        prop,
                                        style.getPropertyValue(prop),
                                    ])
                                ),
                            ]
                        })
                    ),
                {
                    ids: elements.map((element) => element.id),
                    props: [...properties],
                }
            )
        } finally {
            await page.close()
        }
    }

    /** Renders `page` and reads the computed `properties` of every element with an id. */
    async page(
        page: WitnessPage,
        properties: readonly string[]
    ): Promise<RenderedPage> {
        const tab = await this.#browser.newPage({
            viewport: { width: page.width ?? 1280, height: 720 },
            colorScheme: page.colorScheme ?? 'light',
        })
        try {
            const html = Object.entries(page.html ?? {})
                .map(([name, value]) => ` ${name}="${attribute(value)}"`)
                .join('')
            await tab.setContent(
                `<!doctype html><html${html}><head>${page.stylesheets.map(styleElement).join('')}</head><body>${page.body}</body></html>`
            )
            if (page.hover !== undefined) await tab.hover(`#${page.hover}`)
            return await tab.evaluate((props: readonly string[]) => {
                const styles: Record<string, Record<string, string>> = {}
                for (const element of document.querySelectorAll('[id]')) {
                    const computed = getComputedStyle(element)
                    styles[element.id] = Object.fromEntries(
                        props.map((prop) => [
                            prop,
                            computed.getPropertyValue(prop),
                        ])
                    )
                }
                const keyframes: string[] = []
                for (const sheet of document.styleSheets)
                    for (const rule of sheet.cssRules)
                        if (rule instanceof CSSKeyframesRule)
                            keyframes.push(rule.name)
                return {
                    styles,
                    colorScheme: getComputedStyle(document.documentElement)
                        .colorScheme,
                    keyframes,
                }
            }, properties)
        } finally {
            await tab.close()
        }
    }

    /** The computed `properties` of elements by id, on a served page once it has loaded. */
    async pageComputed(
        url: string,
        ids: readonly string[],
        properties: readonly string[]
    ): Promise<ComputedStyles> {
        const page = await this.#browser.newPage()
        try {
            await page.goto(url, { waitUntil: 'load' })
            await page.waitForFunction(
                (wanted) =>
                    wanted.every(
                        (id) => document.getElementById(id)?.className
                    ),
                [...ids]
            )
            return await page.evaluate(
                ({ wanted, props }) =>
                    Object.fromEntries(
                        wanted.map((id) => {
                            const style = getComputedStyle(
                                document.getElementById(id)!
                            )
                            return [
                                id,
                                Object.fromEntries(
                                    props.map((prop) => [
                                        prop,
                                        style.getPropertyValue(prop),
                                    ])
                                ),
                            ]
                        })
                    ),
                { wanted: [...ids], props: [...properties] }
            )
        } finally {
            await page.close()
        }
    }

    /**
     * Opens `url` in a tab of its own, waits for the network to settle and runs `work` on the tab. Returns the work's
     * result with the errors the page raised, so a caller can require a clean page.
     */
    async visit<T>(
        url: string,
        work: (tab: Page) => Promise<T>,
        view: VisitView = {}
    ): Promise<Visit<T>> {
        const context = await this.#browser.newContext({
            colorScheme: view.colorScheme ?? 'light',
            ...(view.viewport ? { viewport: view.viewport } : {}),
        })
        try {
            const errors: string[] = []
            const tab = await context.newPage()
            tab.on('pageerror', (error) =>
                errors.push(`pageerror: ${error.message}`)
            )
            tab.on('console', (message) => {
                if (message.type() === 'error')
                    errors.push(`console: ${message.text()}`)
            })
            await tab.goto(url, { waitUntil: 'networkidle' })
            return { result: await work(tab), errors }
        } finally {
            await context.close()
        }
    }

    async close(): Promise<void> {
        await this.#browser.close()
    }
}
