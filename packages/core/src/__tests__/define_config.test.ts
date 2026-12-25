import { defineConfig } from '@tailwind-x/core/config'
import { expect, test } from 'vitest'

test('defineConfig returns the config as written; the session normalizes it', () => {
    const config = {
        entries: { app: { css: './src/app.css', include: ['src/**/*.tsx'] } },
    }
    expect(defineConfig(config)).toBe(config)
})
