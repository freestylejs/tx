import tx from '@tailwind-x/core/vite'
import { defineConfig } from 'vite'

// The playground UI is itself a tailwind-x application: its styles go through
// the same Vite plugin and engine that sessions exercise.
export default defineConfig({
    plugins: [tx()],
    server: { host: '127.0.0.1' },
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        chunkSizeWarningLimit: 8192,
    },
    worker: { format: 'es' },
})
