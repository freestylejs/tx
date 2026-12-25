import tx from '@tailwind-x/core/vite'
import { defineConfig } from 'vite'

// Two HTML pages, one per tailwind-x entry: `index.html` is the app entry and
// `admin.html` the admin entry.
export default defineConfig({
    plugins: [tx()],
    server: { host: '127.0.0.1' },
    preview: { host: '127.0.0.1' },
    build: {
        rollupOptions: {
            input: { app: 'index.html', admin: 'admin.html' },
        },
    },
})
