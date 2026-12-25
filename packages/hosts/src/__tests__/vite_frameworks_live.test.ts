/**
 * Live tier: the Vite host in front of a framework plugin (architecture §10.3, session reference §14) on both Tailwind edges. TX
 * (`enforce: 'pre'`) compiles a `.vue` or `.svelte` file's own bytes; the framework's block requests (`?vue&type=…`,
 * `?svelte&type=style`) stay the framework's. The build ships the residual, TX's classes and the template's raw
 * classes, and the framework compiler accepts the residual with its runtime import.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Edge, edgeProject } from '@tailwind-x/testkit'
import { describe, test } from 'vitest'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const RUNTIME = path.resolve(HERE, '../../../runtime')
const IMPORT = "import { tx } from '@tailwind-x/core'"
const ARCHIVED = `<!--\n<script lang="ts">\n${IMPORT}\nconst archived = tx.style({ padding: 'p-4' })\nconst pick = () => { return tx.className(archived) }\n</script>\n-->\n`

const APP_VUE = `${ARCHIVED}<template>
  <code title="<!--">{{ '<!--' }}</code>
  <div :class="name"><span class="underline">{{ props.on }}</span></div>
</template>
<script setup lang="ts">
${IMPORT}
const s = tx.create({ card: { padding: 'p-6' }, on: { backgroundColor: 'bg-amber-200' } })
const props = defineProps<{ on: boolean; xstyle?: unknown }>()
const name = tx.className(s.card, props.on && s.on, props.xstyle)
</script>

<style>
.plain { color: red; }
</style>
`

const APP_SVELTE = `${ARCHIVED}<code title="<!--">{ '<!--' }</code>
<script lang="ts">
  ${IMPORT}
  const s = tx.create({ card: { padding: 'p-6' }, on: { backgroundColor: 'bg-amber-200' } })
  let { on, xstyle }: { on: boolean; xstyle?: unknown } = $props()
  const name = $derived(tx.className(s.card, on && s.on, xstyle))
</script>

<div class={name}><span class="underline">{on}</span></div>

<style>
  span { color: red; }
</style>
`

function projectWith(edge: Edge, file: string, text: string): string {
    const root = edgeProject(edge, {
        'tx.config.ts': `export default { entries: { app: { css: './src/app.css', include: ['./src/**/*.{ts,vue,svelte}'] } } }\n`,
        'src/app.css': '@import "tailwindcss";\n',
        [`src/${file}`]: text,
        'src/main.ts': `import './app.css'\nexport { default } from './${file}'\n`,
    })
    fs.mkdirSync(path.join(root, 'node_modules/@tailwind-x'), {
        recursive: true,
    })
    fs.symlinkSync(
        RUNTIME,
        path.join(root, 'node_modules/@tailwind-x/runtime'),
        'dir'
    )
    return root
}

/** `vite build` in its own process (support/framework_build.mjs says why). */
function bundle(
    root: string,
    framework: 'vue' | 'svelte'
): { js: string; css: string } {
    const run = spawnSync(
        process.execPath,
        [
            '--conditions=@tailwind-x/source',
            path.join(HERE, 'support/framework_build.mjs'),
            root,
            framework,
        ],
        { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    )
    assert.equal(run.status, 0, run.stderr)
    return JSON.parse(run.stdout) as { js: string; css: string }
}

const hasRule = (css: string, name: string) => css.includes(`.${name}`)

describe.each(['4.0.0', '4.3.5'] as const)(
    'Vite host in front of a framework plugin on Tailwind %s',
    (edge) => {
        for (const [name, file, text, framework] of [
            ['@vitejs/plugin-vue', 'App.vue', APP_VUE, 'vue'],
            [
                '@sveltejs/vite-plugin-svelte',
                'App.svelte',
                APP_SVELTE,
                'svelte',
            ],
        ] as const)
            test(`${name}: the build ships the residual, TX's classes and the template's raw classes`, async () => {
                const root = projectWith(edge, file, text)
                const { js, css } = bundle(root, framework)
                assert.doesNotMatch(js, /\btx\.|from\s*['"]@tailwind-x\/core/u)
                assert.match(
                    js,
                    /__txStyle/u,
                    'the handles are residual literals'
                )
                assert.match(
                    js,
                    /"p-6"/u,
                    'the static half of the dynamic className is folded'
                )
                assert.match(
                    js,
                    /function footprintOf/u,
                    'the dynamic className merges at run time: the runtime is bundled'
                )
                for (const className of ['p-6', 'bg-amber-200', 'underline'])
                    assert.ok(
                        hasRule(css, className),
                        `${name}: .${className} in the CSS`
                    )
                assert.match(
                    css,
                    /color: red/u,
                    'the framework still compiles its style block'
                )
            }, 180_000)
    }
)
