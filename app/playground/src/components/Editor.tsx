import { useEffect, useRef } from 'react'
import { tx } from '@tailwind-x/core'
import type { DiagnosticInfo, FileMap } from '../../shared/protocol.ts'
import { surface } from '../design/styles.js'
import { languageOf, monaco, uriOf } from '../monaco.js'

export interface EditorProps {
    readonly files: FileMap
    readonly open: string
    readonly dark: boolean
    /** The last build's diagnostics: a failure's, or the committed revision's own. */
    readonly diagnostics: readonly DiagnosticInfo[]
    readonly failed: boolean
    readonly reveal: {
        readonly file: string
        readonly line: number
        readonly nonce: number
    } | null
    readonly onChange: (file: string, content: string) => void
}

/** The source editor: one Monaco instance, one model per project file. */
export function Editor({
    files,
    open,
    dark,
    diagnostics,
    failed,
    reveal,
    onChange,
}: EditorProps) {
    const host = useRef<HTMLDivElement>(null)
    const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
    const change = useRef(onChange)
    change.current = onChange

    useEffect(() => {
        const node = host.current
        if (!node) return
        const instance = monaco.editor.create(node, {
            automaticLayout: true,
            fontFamily: '"JetBrains Mono Variable", ui-monospace, monospace',
            fontSize: 12.5,
            lineHeight: 20,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            renderLineHighlight: 'line',
            padding: { top: 12, bottom: 12 },
            tabSize: 2,
            fixedOverflowWidgets: true,
            'semanticHighlighting.enabled': true,
        })
        editor.current = instance
        const subscription = instance.onDidChangeModelContent(() => {
            const model = instance.getModel()
            if (!model) return
            change.current(model.uri.path.slice(1), model.getValue())
        })
        return () => {
            subscription.dispose()
            instance.dispose()
        }
    }, [])

    // Keep one model per project file; never replace a model's text while
    // the user is typing into it (that would reset the cursor).
    useEffect(() => {
        const wanted = new Set(Object.keys(files))
        for (const model of monaco.editor.getModels()) {
            const file = model.uri.path.slice(1)
            if (
                model.uri.scheme !== 'file' ||
                file.startsWith('node_modules/') ||
                file.startsWith('.tx/')
            )
                continue
            if (!wanted.has(file)) model.dispose()
        }
        for (const [file, content] of Object.entries(files)) {
            const uri = uriOf(file)
            const model = monaco.editor.getModel(uri)
            if (!model)
                monaco.editor.createModel(content, languageOf(file), uri)
            else if (model.getValue() !== content) model.setValue(content)
        }
    }, [files])

    useEffect(() => {
        const model = monaco.editor.getModel(uriOf(open))
        if (model && editor.current?.getModel() !== model)
            editor.current?.setModel(model)
    }, [open, files])

    useEffect(() => {
        monaco.editor.setTheme(dark ? 'tx-paper-dark' : 'tx-paper')
    }, [dark])

    // Engine diagnostics become markers at the location the engine names.
    useEffect(() => {
        for (const model of monaco.editor.getModels())
            monaco.editor.setModelMarkers(model, 'tailwind-x', [])
        const byFile = new Map<string, monaco.editor.IMarkerData[]>()
        for (const diagnostic of diagnostics) {
            const location = diagnostic.location
            if (!location) continue
            const model = monaco.editor.getModel(uriOf(location.file))
            if (!model) continue
            const line = Math.min(location.line, model.getLineCount())
            const markers = byFile.get(location.file) ?? []
            markers.push({
                severity: failed
                    ? monaco.MarkerSeverity.Error
                    : monaco.MarkerSeverity.Warning,
                source: 'tailwind-x',
                code: diagnostic.code,
                message: diagnostic.suggestedResolution
                    ? `${diagnostic.message}\n\n${diagnostic.suggestedResolution}`
                    : diagnostic.message,
                startLineNumber: line,
                startColumn: location.column,
                endLineNumber: line,
                endColumn: model.getLineMaxColumn(line),
            })
            byFile.set(location.file, markers)
        }
        for (const [file, markers] of byFile) {
            const model = monaco.editor.getModel(uriOf(file))
            if (model)
                monaco.editor.setModelMarkers(model, 'tailwind-x', markers)
        }
    }, [diagnostics, failed, files])

    useEffect(() => {
        if (!reveal || reveal.file !== open) return
        editor.current?.revealLineInCenter(reveal.line)
        editor.current?.setPosition({ lineNumber: reveal.line, column: 1 })
        editor.current?.focus()
    }, [reveal, open])

    return <div ref={host} data-testid="editor" {...tx.props(surface.cover)} />
}
