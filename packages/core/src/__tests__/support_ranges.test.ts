/** The support table `tx doctor` reports is the facade's optional peers: one authority, held here. */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { SUPPORTED_HOSTS } from '@tailwind-x/model'
import { expect, test } from 'vitest'

test("the support table equals the facade's peerDependencies, name for name and range for range", () => {
    const manifest = JSON.parse(
        readFileSync(
            path.join(import.meta.dirname, '../../package.json'),
            'utf8'
        )
    ) as {
        peerDependencies: Record<string, string>
        peerDependenciesMeta: Record<string, { optional?: boolean }>
    }
    expect(SUPPORTED_HOSTS.map((host) => [host.name, host.range.text])).toEqual(
        Object.entries(manifest.peerDependencies)
    )
    for (const host of SUPPORTED_HOSTS)
        expect(manifest.peerDependenciesMeta[host.name]?.optional).toBe(true)
})
