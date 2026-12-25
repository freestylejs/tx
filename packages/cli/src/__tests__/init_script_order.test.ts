/**
 * Script-order advice: a `build` or `typecheck` script that runs `tsc` (or `vue-tsc`) before
 * anything prepares TX's types gets `likely needs: "tx prepare && <script>"`; nothing else does, and a script named
 * through another script is not followed.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { ScriptOrder } from '../commands/init/script_order.ts'

const order = new ScriptOrder()

describe('script-order advice', () => {
    test('tsc before anything that prepares TX types is advised; nothing else is', () => {
        const advised = [
            'tsc -b && vite build',
            'tsc && next build',
            'tsc --noEmit',
            'tsc -p tsconfig.json && tx build',
            'NODE_ENV=production tsc -b && vite build',
            'cross-env NODE_ENV=production tsc -b && vite build',
            'npx tsc --noEmit && webpack',
            'pnpm exec tsc -b; vite build',
            'bun x tsc -b && vite build',
            'bunx tsc --noEmit',
            'node_modules/.bin/tsc -b && vite build',
            'vue-tsc -b && vite build',
            'npx vue-tsc --noEmit',
        ]
        const quiet = [
            'vite build',
            'next build',
            'tx prepare && tsc -b && vite build',
            'tx check && tsc --noEmit',
            'vite build && tsc --noEmit',
            'npm run x && vite build',
            'npm run typecheck && vite build',
            'tsc-alias -p tsconfig.json',
            'vite build && vue-tsc --noEmit',
            'eslint . && vite build',
        ]
        for (const script of advised)
            assert.equal(order.runsTscFirst(script), true, script)
        for (const script of quiet)
            assert.equal(order.runsTscFirst(script), false, script)
    })

    test('the advice names build and typecheck in script order, and only an object of scripts is read', () => {
        assert.deepEqual(
            order.advice({
                build: 'tsc -b && vite build',
                typecheck: 'tsc --noEmit',
                dev: 'tsc -w',
            }),
            [
                'scripts.build runs tsc before tailwind-x prepares its types; likely needs: "tx prepare && tsc -b && vite build"',
                'scripts.typecheck runs tsc before tailwind-x prepares its types; likely needs: "tx prepare && tsc --noEmit"',
            ]
        )
        assert.deepEqual(order.advice({ build: 'vite build' }), [])
        assert.deepEqual(order.advice(undefined), [])
        assert.deepEqual(order.advice(['tsc']), [])
        assert.deepEqual(order.advice(null), [])
    })
})
