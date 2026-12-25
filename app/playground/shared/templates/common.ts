// The files every template shares, and the helper that completes a template's own.
import type { FileMap } from '../protocol.ts'

export const INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>tailwind-x playground</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`

export const MAIN_TSX = `import './styles.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'

createRoot(document.getElementById('root')!).render(<App />)
`

export const STYLES_CSS = `@import "tailwindcss";
`

export const TX_CONFIG = `import { defineConfig } from "@tailwind-x/core/config";

export default defineConfig({
  entries: {
    app: {
      css: "./src/styles.css",
      include: ["./src/**/*.{ts,tsx}"],
      output: "./tx-build/styles.css",
    },
  },
});
`

// The token contract and theme most templates share.
export const DESIGN_TS = `import { tx } from '@tailwind-x/core'

export const tokens = tx.defineTokens({
  color: {
    surface: tx.token(),
    foreground: tx.token(),
    accent: tx.token(),
  },
  radius: { panel: tx.token() },
})

export const theme = tx.createTheme(
  tokens,
  {
    color: {
      surface: ['#ffffff', '#111318'],
      foreground: ['#111318', '#f7f8fa'],
      accent: ['#315efb', '#8aa4ff'],
    },
    radius: { panel: '0.75rem' },
  },
  { defaultMode: 'system' }
)
`

/** A project: the shared files, `design` as `src/design.ts` (none for `null`), then the template's own. */
export function project(
    files: FileMap,
    design: string | null = DESIGN_TS
): FileMap {
    return {
        'index.html': INDEX_HTML,
        'tx.config.ts': TX_CONFIG,
        'src/styles.css': STYLES_CSS,
        'src/main.tsx': MAIN_TSX,
        ...(design === null ? {} : { 'src/design.ts': design }),
        ...files,
    }
}
