// The browser the acceptance drives: an installed Chromium or Playwright
// headless shell, found and never downloaded. `TX_CHROMIUM` names one, else the
// newest headless shell (then Chromium) in Playwright's cache
// (`~/Library/Caches/ms-playwright` on macOS, `~/.cache/ms-playwright` on
// Linux), else `CHROMIUM_BIN`.
import { existsSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { type Browser, chromium } from 'playwright-core'

const revisionOf = (name: string) => Number(/-(\d+)$/u.exec(name)?.[1] ?? 0)

/** A headless shell's executable inside its install directory, per platform build. */
const HEADLESS_SHELLS = [
    'chrome-headless-shell-linux64/chrome-headless-shell',
    'chrome-linux/headless_shell',
    'chrome-headless-shell-mac-arm64/chrome-headless-shell',
    'chrome-headless-shell-mac-x64/chrome-headless-shell',
]

/** The browser executable to drive, or `null` when none is installed. */
export function chromiumExecutable(
    env: Readonly<Record<string, string | undefined>> = process.env,
    platform: NodeJS.Platform = process.platform
): string | null {
    if (env.TX_CHROMIUM && existsSync(env.TX_CHROMIUM)) return env.TX_CHROMIUM
    const cache = path.join(
        os.homedir(),
        platform === 'darwin'
            ? 'Library/Caches/ms-playwright'
            : '.cache/ms-playwright'
    )
    const installed = existsSync(cache) ? readdirSync(cache) : []
    const candidates = [
        ...installed
            .filter((name) => name.startsWith('chromium_headless_shell-'))
            .sort((a, b) => revisionOf(b) - revisionOf(a))
            .flatMap((name) =>
                HEADLESS_SHELLS.map((shell) => path.join(cache, name, shell))
            ),
        ...installed
            .filter((name) => name.startsWith('chromium-'))
            .sort((a, b) => revisionOf(b) - revisionOf(a))
            .map((name) => path.join(cache, name, 'chrome-linux64/chrome')),
        ...(env.CHROMIUM_BIN ? [env.CHROMIUM_BIN] : []),
    ]
    return candidates.find((file) => existsSync(file)) ?? null
}

export async function launchChromium(): Promise<Browser> {
    const executablePath = chromiumExecutable()
    if (executablePath === null)
        throw new Error(
            'no Chromium found: set TX_CHROMIUM, or install a Playwright headless shell'
        )
    return chromium.launch({ executablePath, headless: true })
}
