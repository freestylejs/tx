// What an install holds, read from the packages' own manifests.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { InstalledInfo } from '../shared/protocol.ts'
import { Reader } from '../shared/reader.ts'

export function installedVersion(directory: string, name: string): string {
    const file = path.join(directory, 'node_modules', name, 'package.json')
    return Reader.json(readFileSync(file, 'utf8'), file).string('version')
}

export function readInstalled(directory: string): InstalledInfo {
    return {
        tailwindcss: installedVersion(directory, 'tailwindcss'),
        oxide: installedVersion(directory, '@tailwindcss/oxide'),
        vite: installedVersion(directory, 'vite'),
    }
}
