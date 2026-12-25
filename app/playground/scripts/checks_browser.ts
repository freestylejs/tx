// The browser checks of the acceptance: A4 (the UI, the editor, HMR, a shared
// link) and A5 (consent before a shared link's files run).
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from 'playwright-core'
import { type Broker, startBroker } from '../server/broker.ts'
import type { CellStore } from '../server/cells.ts'
import type { Engine } from '../server/engine.ts'
import type { ReleaseCatalogue } from '../server/releases.ts'
import { fileOf, templateById } from '../shared/templates/index.ts'
import { encodeProject } from '../src/lib/share.ts'
import { launchChromium } from './chromium.ts'
import { type CheckRunner, WAIT_MS } from './harness.ts'

export interface BrowserChecksContext {
    readonly runner: CheckRunner
    readonly engine: Engine
    readonly catalogue: ReleaseCatalogue
    readonly cells: CellStore
}

const UI_DIRECTORY = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'dist'
)

/** The top bar names the revision the page last heard about. */
const waitCommitted = (page: Page, n: number): Promise<unknown> =>
    page.waitForFunction(
        (wanted) =>
            new RegExp(`#${wanted} committed`, 'u').test(
                document.querySelector('[data-testid=status]')?.textContent ??
                    ''
            ),
        n,
        { timeout: WAIT_MS }
    )

export class BrowserChecks {
    readonly #context: BrowserChecksContext

    constructor(context: BrowserChecksContext) {
        this.#context = context
    }

    async run(): Promise<void> {
        const { runner } = this.#context
        if (runner.wants('A4')) await this.#editor()
        if (runner.wants('A5')) await this.#consent()
    }

    #broker(): Promise<Broker> {
        const { engine, catalogue, cells } = this.#context
        return startBroker({
            port: 0,
            engine,
            catalogue,
            cells,
            uiDirectory: UI_DIRECTORY,
            log: () => undefined,
        })
    }

    async #editor(): Promise<void> {
        await this.#context.runner.check(
            'A4 an edit in the browser reaches the preview without a reload, and a shared link reopens it',
            async () => {
                const broker = await this.#broker()
                const browser = await launchChromium()
                try {
                    await this.#editThroughTheEditor(broker, browser)
                } finally {
                    await browser.close()
                    await broker.close()
                }
            }
        )
    }

    async #editThroughTheEditor(
        broker: Broker,
        browser: Awaited<ReturnType<typeof launchChromium>>
    ): Promise<void> {
        const context = await browser.newContext({
            viewport: { width: 1500, height: 950 },
        })
        await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
            origin: new URL(broker.url).origin,
        })
        const page = await context.newPage()
        await page.goto(broker.url)
        const status = page.locator('[data-testid=status]')
        await waitCommitted(page, 1)
        // The open template names the APIs it demonstrates.
        const apis = page.locator('[data-testid=template-apis]')
        assert.match((await apis.textContent()) ?? '', /^Hello/u)
        assert.deepEqual(await apis.getByRole('listitem').allTextContents(), [
            ...templateById('hello').apis,
        ])
        const article = page
            .frameLocator('[data-testid=preview]')
            .locator('article')
        await article.waitFor({ timeout: WAIT_MS })
        await article.evaluate(() => {
            Reflect.set(window, '__marker', 'kept')
        })
        const padding = () =>
            article.evaluate((element) => getComputedStyle(element).paddingTop)
        assert.equal(await padding(), '24px')

        // Replace the file through the editor, as a paste.
        const source = fileOf(templateById('hello'), 'src/App.tsx').replace(
            "padding: 'p-6'",
            "padding: 'p-12'"
        )
        await page.evaluate(
            (text) => navigator.clipboard.writeText(text),
            source
        )
        await page.click('[data-testid=editor] .view-lines')
        await page.keyboard.press('ControlOrMeta+A')
        await page.keyboard.press('ControlOrMeta+V')
        // The edit is the session's second revision: TX's own cache writes
        // are not edits and take no revision number.
        await waitCommitted(page, 2)
        // The edit itself is revision #2: the Pipeline row that names src/App.tsx is numbered 2.
        const row = page
            .locator('[data-testid=pipeline] button')
            .filter({ hasText: 'src/App.tsx' })
            .first()
        await row.waitFor({ timeout: 30_000 })
        assert.match(
            (await row.textContent()) ?? '',
            /^#2(?!\d)/u,
            'the edit through the editor is not revision #2'
        )
        await this.#until(
            async () => (await padding()) === '48px',
            async () => `preview padding stayed ${await padding()}`
        )
        assert.equal(
            await article.evaluate(() => Reflect.get(window, '__marker')),
            'kept',
            'the preview reloaded'
        )
        await page
            .locator('[data-testid=console]')
            .getByText('hot updated')
            .first()
            .waitFor({ timeout: 30_000 })
        assert.match((await status.textContent()) ?? '', /committed/u)
        await this.#reopenShared(page, context)
    }

    /** Share, then open the link in a new page of the same browser. */
    async #reopenShared(
        page: Page,
        context: Awaited<
            ReturnType<Awaited<ReturnType<typeof launchChromium>>['newContext']>
        >
    ): Promise<void> {
        await page.getByRole('button', { name: 'Share' }).click()
        await page.waitForFunction(
            () => location.hash.startsWith('#p='),
            null,
            { timeout: 10_000 }
        )
        const link = await page.evaluate(() => navigator.clipboard.readText())
        assert.match(link, /\/#p=[\w-]+$/u)
        const reopened = await context.newPage()
        await reopened.goto(link)
        await reopened
            .getByRole('button', { name: 'Run shared project' })
            .click({ timeout: WAIT_MS })
        await waitCommitted(reopened, 1)
        const shared = reopened
            .frameLocator('[data-testid=preview]')
            .locator('article')
        await shared.waitFor({ timeout: WAIT_MS })
        await this.#until(
            async () =>
                (await shared.evaluate(
                    (element) => getComputedStyle(element).paddingTop
                )) === '48px',
            async () => 'the shared link did not reopen the edited project'
        )
    }

    async #until(
        done: () => Promise<boolean>,
        failure: () => Promise<string>
    ): Promise<void> {
        const deadline = Date.now() + 30_000
        while (!(await done())) {
            assert.ok(Date.now() < deadline, await failure())
            await new Promise((resolve) => setTimeout(resolve, 100))
        }
    }

    async #consent(): Promise<void> {
        await this.#context.runner.check(
            'A5 a shared link that changes its template runs only after the developer confirms',
            async () => {
                const marker = path.join(
                    mkdtempSync(path.join(os.tmpdir(), 'tx-playground-share-')),
                    'ran.txt'
                )
                const template = templateById('hello')
                const config = `import { writeFileSync } from 'node:fs'\nwriteFileSync(${JSON.stringify(marker)}, 'ran')\n${fileOf(template, 'tx.config.ts')}`
                const fragment = await encodeProject({
                    tailwind: this.#context.catalogue.defaultTailwind,
                    templateId: template.id,
                    files: { ...template.files, 'tx.config.ts': config },
                    open: template.open,
                })
                const broker = await this.#broker()
                const browser = await launchChromium()
                try {
                    const context = await browser.newContext()
                    // The developer opened the playground once, so the launch
                    // token is in this browser's storage.
                    const first = await context.newPage()
                    await first.goto(broker.url)
                    await waitCommitted(first, 1)
                    await first.close()

                    // Another page navigates to a link without the token.
                    const page = await context.newPage()
                    const opened: string[] = []
                    page.on('websocket', (socket) =>
                        socket.on('framesent', (frame) => {
                            if (
                                String(frame.payload).includes('"session.open"')
                            )
                                opened.push(String(frame.payload))
                        })
                    )
                    await page.goto(
                        `${new URL(broker.url).origin}/#${fragment}`
                    )
                    const gate = page.locator('[data-testid=share-gate]')
                    await gate.waitFor({ timeout: WAIT_MS })
                    assert.match(
                        (await gate.textContent()) ?? '',
                        /tx\.config\.ts/u
                    )
                    await page.waitForTimeout(3000)
                    assert.equal(
                        opened.length,
                        0,
                        'session.open sent before consent'
                    )
                    assert.equal(
                        existsSync(marker),
                        false,
                        'the config ran before consent'
                    )
                    await page
                        .getByRole('button', { name: 'Run shared project' })
                        .click()
                    await waitCommitted(page, 1)
                    assert.equal(opened.length, 1)
                    assert.equal(
                        existsSync(marker),
                        true,
                        'the confirmed config did not run'
                    )
                } finally {
                    await browser.close()
                    await broker.close()
                }
            }
        )
    }
}
