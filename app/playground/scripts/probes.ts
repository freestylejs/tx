// A1's last assertion: the preview shows what the template declares (its
// probes), in light mode, in Chromium, with no page error and no console error.
import assert from 'node:assert/strict'
import type { Browser } from 'playwright-core'
import type { Template } from '../shared/templates/index.ts'

const cssName = (property: string) =>
    property.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)

export async function assertProbes(
    browser: Browser,
    previewUrl: string,
    template: Template
): Promise<void> {
    if (template.probes.length === 0) return
    const page = await browser.newPage({
        viewport: { width: 1280, height: 900 },
        colorScheme: 'light',
    })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    page.on('console', (message) => {
        if (message.type() === 'error')
            errors.push(`console: ${message.text()}`)
    })
    try {
        await page.goto(previewUrl, { waitUntil: 'networkidle' })
        for (const probe of template.probes) {
            const element = page.locator(probe.selector).first()
            await element.waitFor({ timeout: 30_000 })
            assert.equal(
                await element.evaluate(
                    (node, property) =>
                        getComputedStyle(node).getPropertyValue(property),
                    cssName(probe.property)
                ),
                probe.value,
                `${probe.selector} ${probe.property}`
            )
        }
        assert.deepEqual(errors, [], 'the preview raised errors')
    } finally {
        await page.close()
    }
}
