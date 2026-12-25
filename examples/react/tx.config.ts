import { defineConfig } from '@tailwind-x/core/config'
import { txPreset } from './src/shared/tx.preset.ts'

// Two independent entries: each has its own CSS entry, sources, output and
// root Theme Family. The root `@tailwind-x/core` import types `app`; the admin
// sources import `@tailwind-x/core/entries/admin`.
export default defineConfig({
    presets: [txPreset],
    defaultEntry: 'app',
    entries: {
        app: {
            css: './src/app/styles.css',
            include: ['./src/app/**/*.{ts,tsx}'],
            output: './tx-build/app.css',
            theme: './src/app/design/theme.ts#appTheme',
            cssCandidates: [
                'underline',
                'hidden',
                'text-center',
                'z-10',
                'max-w-sm',
                'inset-shadow-control',
                'perspective-modal',
                'subpixel-antialiased',
                '2xl:p-10',
                'blur-panel',
                'drop-shadow-panel',
                'text-shadow-heading',
                'saturate-50',
                'animate-spin',
                'bg-gradient-to-r',
                'ring-1',
                'backdrop-blur-md',
                'outline-none',
                'shadow-inner',
                'mix-blend-multiply',
                'opacity-0',
                // The document's own canvas (index.html): it paints the
                // theme's default mode before any script runs.
                'bg-surface',
                'text-foreground',
            ],
        },
        admin: {
            css: './src/admin/styles.css',
            include: ['./src/admin/**/*.{ts,tsx}'],
            output: './tx-build/admin.css',
            theme: './src/admin/theme.ts#adminTheme',
            // The document's own canvas (admin.html).
            cssCandidates: ['bg-surface', 'text-foreground'],
        },
    },
})
