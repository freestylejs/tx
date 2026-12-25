import { defineConfig } from '@tailwind-x/core/config'

export default defineConfig({
    entries: {
        app: {
            css: './src/styles.css',
            include: ['./src/**/*.{ts,tsx}'],
            output: './tx-build/styles.css',
            theme: './src/design/theme.ts#appTheme',
        },
    },
    packages: ['@tx-examples/design-system'],
    trust: {
        packages: 'allow-listed-packages',
        packageAllowlist: ['@tx-examples/design-system'],
    },
})
