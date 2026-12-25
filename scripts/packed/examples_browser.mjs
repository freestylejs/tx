// What the `examples` case reads in a browser (scripts/packed/examples.mjs): the built dashboard and the built React
// showcase, served by `vite preview` and loaded in the test kit's headless Chromium. A page must load with no page error
// and no console error, and each page carries computed-style witnesses of the example's own tokens. Every check throws
// what it found wrong; a witness records each as a step of the case.
import { readFileSync } from 'node:fs'
import path from 'node:path'

const settle = (tab, ms = 600) => tab.waitForTimeout(ms)

/** Opens a page of the dashboard by its link in the main navigation. */
const navigate = (tab, name) =>
    tab.locator('nav[aria-label=Main]').getByText(name).click()

/** A property of the first element matching `selector`, as the browser computes it. */
const style = (tab, selector, property) =>
    tab.$eval(
        selector,
        (element, name) => getComputedStyle(element).getPropertyValue(name),
        property
    )

/** An element's side over its parent's, in layout pixels: how much of its container a dynamic value fills. */
const ratio = (locator, side) =>
    locator.evaluate(
        (element, key) =>
            element.getBoundingClientRect()[key] /
            element.parentElement.getBoundingClientRect()[key],
        side
    )

function expectEqual(actual, expected, what) {
    if (actual !== expected)
        throw new Error(`${what} is ${actual}, expected ${expected}`)
}

function expectClose(actual, expected, what, tolerance = 0.02) {
    if (Math.abs(actual - expected) > tolerance)
        throw new Error(`${what} is ${actual}, expected about ${expected}`)
}

function expectClean(errors, what) {
    if (errors.length > 0)
        throw new Error(`${what} raised:\n${errors.join('\n')}`)
}

/** The base of a witness: a browser, the preview's address and the case's record. */
class AppWitness {
    constructor(browser, base, record) {
        this.browser = browser
        this.base = base
        this.record = record
    }

    /** One recorded step: a page visit whose `work` asserts and whose page must stay free of errors. */
    async page(label, route, work, view) {
        return this.record.checkAsync(label, async () => {
            const { result, errors } = await this.browser.visit(
                `${this.base}${route}`,
                work,
                view
            )
            expectClean(errors, label)
            return result
        })
    }
}

const DASHBOARD = {
    frame: '[data-testid=app-root] > div',
    light: {
        canvas: 'rgb(246, 247, 249)',
        raised: 'rgb(240, 242, 245)',
        brand: 'rgb(49, 87, 224)',
        rose: 'rgb(208, 49, 92)',
    },
    dark: {
        canvas: 'rgb(11, 13, 18)',
        brand: 'rgb(125, 152, 255)',
        rose: 'rgb(255, 122, 156)',
    },
}

/** The dashboard: its application tokens, the design system's tokens re-themed per workspace, and runtime values. */
export class DashboardWitness extends AppWitness {
    async verify() {
        const { light, dark, frame } = DASHBOARD
        await this.page(
            'overview (light): tokens and runtime values',
            '/',
            async (tab) => {
                expectEqual(
                    await style(tab, frame, 'background-color'),
                    light.canvas,
                    'the canvas'
                )
                await settle(tab)
                const bars = await tab
                    .locator('[data-testid=revenue-bar]')
                    .count()
                expectEqual(bars, 12, 'the revenue bars')
                expectEqual(
                    await style(
                        tab,
                        '[data-testid=revenue-bar]',
                        'background-color'
                    ),
                    light.brand,
                    'the chart series color'
                )
                // The last month is the maximum, the first is 182 of 302.
                expectClose(
                    await ratio(
                        tab.locator('[data-testid=revenue-bar]').last(),
                        'height'
                    ),
                    1,
                    'the last bar'
                )
                expectClose(
                    await ratio(
                        tab.locator('[data-testid=revenue-bar]').first(),
                        'height'
                    ),
                    182 / 302,
                    'the first bar'
                )
                expectClose(
                    await ratio(
                        tab.locator('[role=meter][aria-label=Storage] > div'),
                        'width'
                    ),
                    0.93,
                    'the storage meter'
                )
            }
        )
        await this.page(
            'overview (dark): the system scheme selects the dark mode',
            '/',
            async (tab) => {
                expectEqual(
                    await style(tab, frame, 'background-color'),
                    dark.canvas,
                    'the dark canvas'
                )
                expectEqual(
                    await style(
                        tab,
                        '[data-testid=revenue-bar]',
                        'background-color'
                    ),
                    dark.brand,
                    'the dark chart series color'
                )
            },
            { colorScheme: 'dark' }
        )
        await this.page(
            'invoices: the design system classes compile in this app',
            '/',
            async (tab) => {
                await navigate(tab, 'Invoices')
                expectEqual(
                    await tab.locator('[data-testid=invoice-row]').count(),
                    8,
                    'the invoice rows'
                )
                expectEqual(
                    await style(tab, 'th', 'background-color'),
                    light.raised,
                    'the table head'
                )
                await tab.getByLabel('Select INV-2041').check()
                await settle(tab, 100)
                const summary = await tab
                    .locator('[data-testid=selection-summary]')
                    .innerText()
                if (!summary.startsWith('1 selected'))
                    throw new Error(`the summary reads ${summary}`)
            }
        )
        await this.page(
            'settings: an accent re-themes the library tokens, and the mode switches',
            '/',
            async (tab) => {
                await navigate(tab, 'Settings')
                const save = 'button[type=submit]'
                expectEqual(
                    await style(tab, save, 'background-color'),
                    light.brand,
                    'the brand button'
                )
                await tab.getByRole('tab', { name: 'Rose' }).click()
                await settle(tab, 400)
                expectEqual(
                    await style(tab, save, 'background-color'),
                    light.rose,
                    'the rose accent'
                )
                await tab.getByRole('tab', { name: 'Dark' }).click()
                await settle(tab, 400)
                expectEqual(
                    await style(tab, frame, 'background-color'),
                    dark.canvas,
                    'the explicit dark mode'
                )
                expectEqual(
                    await style(tab, save, 'background-color'),
                    dark.rose,
                    'the dark rose accent'
                )
                expectEqual(
                    await tab.evaluate(() =>
                        document.documentElement.getAttribute('data-tx-mode')
                    ),
                    'dark',
                    'the mode attribute'
                )
            }
        )
    }
}

const SHOWCASE = {
    app: { light: 'rgb(255, 255, 255)', dark: 'rgb(17, 19, 24)' },
    admin: { light: 'rgb(246, 247, 249)', dark: 'rgb(13, 17, 23)' },
}

/** What a catalogue scenario's `expected` field names, read from the scenario's target element. */
const EXPECTATIONS = {
    paddingTop: (tab, scenario) => style(tab, target(scenario), 'padding-top'),
    flexDirection: (tab, scenario) =>
        style(tab, target(scenario), 'flex-direction'),
    disabled: (tab, scenario) =>
        tab.$eval(target(scenario), (element) => element.disabled === true),
    dataOpen: (tab, scenario) =>
        tab.$eval(target(scenario), (element) =>
            element.hasAttribute('data-open')
        ),
    // The checkbox is the element the action checks; the target is the label it styles.
    checked: (tab, scenario) =>
        tab.$eval(
            `[data-scenario="${scenario.action.target}"]`,
            (element) => element.checked === true
        ),
    widthRatio: (tab) =>
        ratio(tab.locator('[data-scenario=progress-fill]'), 'width'),
}

const target = (scenario) => `[data-scenario="${scenario.target}"]`

/**
 * The scenario's action that changes what `expected` reads. A click is the element's own `click()` (the modal's
 * overlay covers its page, so a pointer click would land on the overlay); a check is a pointer check.
 */
async function act(tab, scenario) {
    const kind = scenario.action?.kind
    if (kind !== 'click' && kind !== 'check') return
    const locator = tab.locator(`[data-scenario="${scenario.action.target}"]`)
    if (kind === 'check') await locator.check()
    else await locator.evaluate((element) => element.click())
    await settle(tab, 100)
}

/** The React showcase: both HTML pages, their own themes, a runtime value, and every scenario of the catalogue. */
export class ShowcaseWitness extends AppWitness {
    constructor(browser, base, record, source) {
        super(browser, base, record)
        this.source = source
    }

    /** How many scenarios the catalogue's source declares. */
    declared() {
        const text = readFileSync(
            path.join(this.source, 'src/scenarios/catalog.ts'),
            'utf8'
        )
        return text.match(/^ {4}scenario\(\{$/gmu)?.length ?? 0
    }

    async verify() {
        const root = '[data-testid=playground-root]'
        let catalog = []
        for (const entry of ['app', 'admin']) {
            const page = entry === 'app' ? '/' : '/admin.html'
            for (const scheme of ['light', 'dark']) {
                await this.page(
                    `${entry} page (${scheme}): the entry's theme paints the canvas`,
                    page,
                    async (tab) => {
                        expectEqual(
                            await style(tab, root, 'background-color'),
                            SHOWCASE[entry][scheme],
                            `the ${entry} canvas`
                        )
                        expectEqual(
                            await style(tab, 'html', 'background-color'),
                            SHOWCASE[entry][scheme],
                            `the ${entry} document`
                        )
                        if (entry === 'app' && scheme === 'light')
                            catalog = await tab.evaluate(
                                () => window.txPlaygroundCatalog
                            )
                    },
                    { colorScheme: scheme }
                )
            }
        }
        await this.page(
            'app page: a runtime value and component state',
            '/',
            async (tab) => {
                await tab.getByTestId('state-counter').click()
                expectEqual(
                    await tab.getByTestId('state-counter').innerText(),
                    'Stateful counter: 1',
                    'the counter'
                )
                await tab.getByLabel('Playground progress').fill('80')
                expectEqual(
                    await tab.getByTestId('progress-value').innerText(),
                    '80%',
                    'the progress readout'
                )
                expectClose(
                    await ratio(
                        tab.locator('.inset-y-0.left-0').first(),
                        'width'
                    ),
                    0.8,
                    'the progress fill'
                )
            }
        )
        await this.scenarios(catalog)
    }

    /** Every scenario of the catalogue is reached in the built app, its root renders and its target is there. */
    async scenarios(catalog) {
        await this.record.checkAsync(
            'the catalogue in the built app is the catalogue in the source',
            async () => {
                const declared = this.declared()
                if (declared === 0 || catalog.length !== declared)
                    throw new Error(
                        `the built app lists ${catalog.length} scenarios, the source declares ${declared}`
                    )
                return `${declared} scenarios`
            }
        )
        const failures = []
        for (const scenario of catalog) {
            const page = scenario.entry === 'admin' ? '/admin.html' : '/'
            const url = `${this.base}${page}?scenario=${scenario.id}`
            try {
                const { errors } = await this.browser.visit(
                    url,
                    (tab) => this.reached(tab, scenario),
                    {
                        viewport: scenario.viewport,
                        colorScheme: scenario.colorScheme,
                    }
                )
                expectClean(errors, scenario.id)
            } catch (error) {
                failures.push(
                    `${scenario.id}: ${error instanceof Error ? error.message : error}`
                )
            }
        }
        await this.record.checkAsync(
            `${catalog.length} scenarios reached, each root rendered`,
            async () => {
                if (failures.length > 0) throw new Error(failures.join('\n'))
                return `${catalog.length} scenarios`
            }
        )
    }

    async reached(tab, scenario) {
        const root = `[data-testid=playground-root][data-scenario-id="${scenario.id}"][data-playground-ready=true]`
        await tab.waitForSelector(root, { timeout: 15_000 })
        expectEqual(
            await tab.getAttribute(root, 'data-entry'),
            scenario.entry,
            'the entry'
        )
        expectEqual(
            await tab.getAttribute(root, 'data-tx-mode'),
            scenario.mode,
            'the theme mode'
        )
        const section = `[aria-label="Scenario ${scenario.id}"], ${root} main section`
        if ((await tab.locator(`${section} *`).count()) === 0)
            throw new Error('the scenario root is empty')
        if (
            (await tab
                .locator(`[data-scenario="${scenario.target}"]`)
                .count()) === 0
        )
            throw new Error(
                `no element carries data-scenario="${scenario.target}"`
            )
        await act(tab, scenario)
        for (const [key, expected] of Object.entries(scenario.expected ?? {})) {
            const read = EXPECTATIONS[key]
            if (
                read === undefined ||
                (scenario.action !== undefined &&
                    !['click', 'check'].includes(scenario.action.kind))
            )
                continue
            const actual = await read(tab, scenario)
            if (typeof expected === 'number' && typeof actual === 'number')
                expectClose(actual, expected, key)
            else expectEqual(actual, expected, key)
        }
    }
}
