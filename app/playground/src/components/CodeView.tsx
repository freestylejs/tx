import { useEffect, useRef } from 'react'
import { tx } from '@tailwind-x/core'
import { section } from '../design/styles.js'
import { monaco } from '../monaco.js'

/** A read-only view of engine output, with the editor's highlighting. */
export function CodeView({
    value,
    language,
    dark,
    label,
}: {
    readonly value: string
    readonly language: string
    readonly dark: boolean
    readonly label: string
}) {
    const host = useRef<HTMLDivElement>(null)
    const view = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)

    useEffect(() => {
        const node = host.current
        if (!node) return
        const instance = monaco.editor.create(node, {
            readOnly: true,
            domReadOnly: true,
            automaticLayout: true,
            fontFamily: '"JetBrains Mono Variable", ui-monospace, monospace',
            fontSize: 12,
            lineHeight: 18,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            renderLineHighlight: 'none',
            padding: { top: 8, bottom: 8 },
            folding: true,
            wordWrap: 'off',
            ariaLabel: label,
        })
        view.current = instance
        return () => {
            instance.getModel()?.dispose()
            instance.dispose()
        }
    }, [label])

    useEffect(() => {
        const instance = view.current
        if (!instance) return
        const current = instance.getModel()
        if (current && current.getLanguageId() === language) {
            if (current.getValue() !== value) current.setValue(value)
            return
        }
        current?.dispose()
        instance.setModel(monaco.editor.createModel(value, language))
    }, [value, language])

    useEffect(() => {
        monaco.editor.setTheme(dark ? 'tx-paper-dark' : 'tx-paper')
    }, [dark])

    return <div ref={host} {...tx.props(section.scroll)} />
}
