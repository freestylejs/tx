/**
 * The facade's peers: the project's own Tailwind and Oxide are required, and the support table `tx doctor` reports is
 * the optional ones (one authority, held here).
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { SUPPORTED_HOSTS } from '@tailwind-x/model'
import { expect, test } from 'vitest'

test('the required peers are Tailwind and Oxide 4.x; the support table equals the optional ones, name for name and range for range', () => {
    const manifest = JSON.parse(
        readFileSync(
            path.join(import.meta.dirname, '../../package.json'),
            'utf8'
        )
    ) as {
        peerDependencies: Record<string, string>
        peerDependenciesMeta: Record<string, { optional?: boolean }>
    }
    const peers = Object.entries(manifest.peerDependencies)
    const optional = ([name]: [string, string]) =>
        manifest.peerDependenciesMeta[name]?.optional === true
    expect(peers.filter((peer) => !optional(peer))).toEqual([
        ['tailwindcss', '>=4.0.0 <5.0.0'],
        ['@tailwindcss/oxide', '>=4.0.0 <5.0.0'],
    ])
    expect(peers.filter(optional)).toEqual(
        SUPPORTED_HOSTS.map((host) => [host.name, host.range.text])
    )
})
