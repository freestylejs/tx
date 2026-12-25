import { defineConfig } from '@tailwind-x/core/config'

export default defineConfig({
    entries: {
        app: {
            css: './src/styles.css',
            include: ['./src/**/*.{ts,tsx}'],
            theme: './src/theme.ts#uiTheme',
        },
    },
    // What `tx package` writes: the linked index (`txManifest`) and the precompiled modules (`main`).
    package: { linked: 'dist/tx', precompiled: 'dist/precompiled' },
})
