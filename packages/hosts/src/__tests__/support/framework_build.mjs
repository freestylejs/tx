// A `vite build` of a project with the TX plugin in front of a framework plugin, in a process of its own: Vitest's
// resolve conditions (`import`, `module`) also steer `require`, which hands @vue/compiler-sfc magic-string's ESM
// namespace instead of its constructor. Usage: `node --conditions=@tailwind-x/source framework_build.mjs <root>
// <vue|svelte>`; prints `{ js, css }` as JSON.
import { svelte } from '@sveltejs/vite-plugin-svelte'
import vue from '@vitejs/plugin-vue'
import { build, defaultClientConditions } from 'vite'
import { tx } from '../../vite/index.ts'

const [root, framework] = process.argv.slice(2)
const result = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [tx(), framework === 'vue' ? vue() : svelte()],
    resolve: { conditions: ['@tailwind-x/source', ...defaultClientConditions] },
    build: {
        write: false,
        minify: false,
        lib: { entry: 'src/main.ts', formats: ['es'], fileName: 'main' },
        rollupOptions: { external: [/^vue(?:\/|$)/u, /^svelte(?:\/|$)/u] },
    },
})
const output = (Array.isArray(result) ? result[0] : result).output
const text = (type) =>
    output
        .filter((item) => item.type === type)
        .map((item) =>
            item.type === 'chunk' ? item.code : String(item.source)
        )
        .join('\n')
process.stdout.write(JSON.stringify({ js: text('chunk'), css: text('asset') }))
