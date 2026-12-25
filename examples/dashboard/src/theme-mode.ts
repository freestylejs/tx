import { useState } from 'react'
import { appTheme } from './design/theme.js'

export type ThemeMode = 'light' | 'dark' | 'system'

/**
 * The root Theme Family paints from `:root`, and `index.html` applies the
 * stored mode before the first frame. Choosing a mode stores it and sets the
 * attribute on `<html>`, which a Vite app does not render with React.
 */
function stored(): ThemeMode {
    try {
        const value = localStorage.getItem('tx-mode')
        return value === 'light' || value === 'dark' ? value : 'system'
    } catch {
        return 'system'
    }
}

function setThemeMode(mode: ThemeMode) {
    for (const [name, value] of Object.entries(appTheme.attrs(mode)))
        document.documentElement.setAttribute(name, value)
    try {
        localStorage.setItem('tx-mode', mode)
    } catch {
        // Storage is unavailable: the mode still applies to this page.
    }
}

export function useThemeMode() {
    const [mode, setMode] = useState<ThemeMode>(stored)
    return [
        mode,
        (next: ThemeMode) => {
            setThemeMode(next)
            setMode(next)
        },
    ] as const
}
