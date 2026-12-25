import { defineConfig } from 'vitest/config'

// Tests run on src through the @tailwind-x/source export condition: no dist is needed (architecture §5).
const conditions = ['@tailwind-x/source', 'module', 'node', 'import', 'default']

export default defineConfig({
    resolve: { conditions },
    ssr: { resolve: { conditions } },
    test: {
        root: 'packages',
        include: ['**/src/**/*.test.ts'],
    },
})
