// The sample app of the consumer cases and its checks: one element with four arbitrary-value classes, found in the
// built CSS and, in Chromium, as computed style.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

const BOX = `const styles = tx.create({
    box: {
        display: 'grid',
        padding: 'p-[13px]',
        color: 'text-[#00ff00]',
        backgroundColor: 'bg-[#ff0000]',
    },
})`

export const SAMPLE = {
    vite: {
        'vite.config.ts': `import react from '@vitejs/plugin-react'
import tx from '@tailwind-x/core/vite'
import { defineConfig } from 'vite'

export default defineConfig({ plugins: [tx(), react()] })
`,
        'src/main.tsx': `import './styles.css'
import { createRoot } from 'react-dom/client'
import App from './App'

createRoot(document.getElementById('root')!).render(<App />)
`,
        'src/App.tsx': `import { tx } from '@tailwind-x/core'

${BOX}

export default function App() {
    return (
        <main id="tx-box" {...tx.props(styles.box)}>
            hello tx
        </main>
    )
}
`,
    },
    next: {
        'app/layout.tsx': `import './globals.css'

export default function RootLayout({ children }: { children: React.ReactNode }) {
    return (
        <html lang="en">
            <body>{children}</body>
        </html>
    )
}
`,
        'app/page.tsx': `import { tx } from '@tailwind-x/core'

${BOX}

export default function Page() {
    return (
        <main id="tx-box" {...tx.props(styles.box)}>
            hello tx
        </main>
    )
}
`,
        // create-next-app's globals.css has an unlayered `* { padding: 0 }` reset that beats Tailwind's layered
        // utilities (plain Tailwind behaves the same): the sample's stylesheet is the import alone.
        'app/globals.css': '@import "tailwindcss";\n',
        'next.config.ts': `import type { NextConfig } from 'next'
import withTailwindX from '@tailwind-x/core/next'
import txConfig from './tx.config'

const nextConfig: NextConfig = {}

export default withTailwindX(nextConfig, { config: txConfig })
`,
    },
}

/** The text of every CSS file under `dir`. */
export function builtCss(dir) {
    const found = []
    const walk = (current) => {
        if (!existsSync(current)) return
        for (const entry of readdirSync(current, { withFileTypes: true })) {
            const file = path.join(current, entry.name)
            if (entry.isDirectory()) walk(file)
            else if (entry.name.endsWith('.css'))
                found.push(readFileSync(file, 'utf8'))
        }
    }
    walk(dir)
    return found.join('\n')
}

/** The sample's declarations are in `css`. */
export function assertSampleCss(css) {
    for (const pattern of [/ff0000/iu, /00ff00/iu, /13px/u])
        if (!pattern.test(css))
            throw new Error(`the built CSS lacks ${pattern}`)
    return `${css.length} bytes of CSS carry the sample's declarations`
}

const EXPECTED = {
    'background-color': 'rgb(255, 0, 0)',
    color: 'rgb(0, 255, 0)',
    'padding-top': '13px',
    display: 'grid',
}

/**
 * The sample element's computed style at `url`, in Chromium (the test kit's witness). A dev server injects its CSS
 * after load, so the page is read again until the styles apply or `tries` run out.
 */
export async function assertSamplePage(url, { tries = 20 } = {}) {
    const { ChromiumWitness } = await import(
        new URL('../../packages/testkit/src/browser.ts', import.meta.url).href
    )
    const browser = await ChromiumWitness.launch()
    try {
        let style = {}
        for (let attempt = 0; attempt < tries; attempt += 1) {
            style = (
                await browser.pageComputed(
                    url,
                    ['tx-box'],
                    Object.keys(EXPECTED)
                )
            )['tx-box']
            if (
                Object.entries(EXPECTED).every(
                    ([key, value]) => style[key] === value
                )
            )
                return `computed ${JSON.stringify(style)}`
            await new Promise((resolve) => setTimeout(resolve, 500))
        }
        throw new Error(
            `computed ${JSON.stringify(style)}, expected ${JSON.stringify(EXPECTED)}`
        )
    } finally {
        await browser.close()
    }
}
