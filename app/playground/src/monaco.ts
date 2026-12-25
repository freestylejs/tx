import * as monaco from 'monaco-editor'
import type { EditorTypesInfo } from '../shared/protocol.ts'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import CssWorker from 'monaco-editor/languages/features/css/css.worker?worker'
import HtmlWorker from 'monaco-editor/languages/features/html/html.worker?worker'
import JsonWorker from 'monaco-editor/languages/features/json/json.worker?worker'
import TsWorker from 'monaco-editor/languages/features/typescript/ts.worker?worker'

declare global {
    interface Window {
        MonacoEnvironment?: monaco.Environment
    }
}

self.MonacoEnvironment = {
    getWorker(_id, label) {
        if (label === 'typescript' || label === 'javascript')
            return new TsWorker()
        if (label === 'css') return new CssWorker()
        if (label === 'html') return new HtmlWorker()
        if (label === 'json') return new JsonWorker()
        return new EditorWorker()
    },
}

const typescript = monaco.typescript.typescriptDefaults
typescript.setCompilerOptions({
    target: monaco.typescript.ScriptTarget.ES2020,
    module: monaco.typescript.ModuleKind.ESNext,
    moduleResolution: monaco.typescript.ModuleResolutionKind.NodeJs,
    jsx: monaco.typescript.JsxEmit.ReactJSX,
    strict: true,
    skipLibCheck: true,
    esModuleInterop: true,
    allowNonTsExtensions: true,
    baseUrl: 'file:///',
    typeRoots: ['file:///node_modules/@types'],
})
// Semantic checks wait for the installed package declarations (`setPackageTypes`):
// without them every import is unresolved.
typescript.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSyntaxValidation: false,
})
typescript.setEagerModelSync(true)

// Paper: a warm white ground, quiet ink and one blue.
monaco.editor.defineTheme('tx-paper', {
    base: 'vs',
    inherit: true,
    rules: [
        { token: 'comment', foreground: '8e8e8a', fontStyle: 'italic' },
        { token: 'keyword', foreground: '2d6fcd' },
        { token: 'string', foreground: '2f7d4f' },
        { token: 'number', foreground: '8a6100' },
        { token: 'type', foreground: '6b4fbb' },
    ],
    colors: {
        'editor.background': '#fcfcf9',
        'editor.foreground': '#161616',
        'editorLineNumber.foreground': '#b9b9b4',
        'editorLineNumber.activeForeground': '#5b5b58',
        'editor.lineHighlightBackground': '#f3f3ef',
        'editor.selectionBackground': '#81adec66',
        'editorIndentGuide.background1': '#ececE7',
        'editorWidget.background': '#ffffff',
        'editorWidget.border': '#e0e0dc',
        'scrollbarSlider.background': '#0000001a',
    },
})
monaco.editor.defineTheme('tx-paper-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
        { token: 'comment', foreground: '76766f', fontStyle: 'italic' },
        { token: 'keyword', foreground: '81adec' },
        { token: 'string', foreground: '6fcf95' },
        { token: 'number', foreground: 'ffcf3f' },
        { token: 'type', foreground: 'c2a8ff' },
    ],
    colors: {
        'editor.background': '#181818',
        'editor.foreground': '#ededea',
        'editorLineNumber.foreground': '#555552',
        'editorLineNumber.activeForeground': '#a8a8a4',
        'editor.lineHighlightBackground': '#202020',
        'editor.selectionBackground': '#679eee55',
        'editorWidget.background': '#222222',
        'editorWidget.border': '#343434',
    },
})

export function languageOf(file: string): string {
    if (/\.[cm]?tsx?$/u.test(file)) return 'typescript'
    if (/\.[cm]?jsx?$/u.test(file)) return 'javascript'
    if (file.endsWith('.css')) return 'css'
    if (file.endsWith('.html')) return 'html'
    if (file.endsWith('.json') || file.endsWith('.txr')) return 'json'
    return 'plaintext'
}

export function uriOf(file: string): monaco.Uri {
    return monaco.Uri.parse(`file:///${file}`)
}

let libs: monaco.IDisposable[] = []
let generated: monaco.IDisposable[] = []

/** Installed package declarations for the session's Tailwind release. */
export function setPackageTypes(types: EditorTypesInfo) {
    for (const lib of libs) lib.dispose()
    // Monaco's TypeScript reads no package `exports`: each subpath is mapped to the declaration file `exports` names.
    typescript.setCompilerOptions({
        ...typescript.getCompilerOptions(),
        paths: types.paths,
    })
    libs = Object.entries(types.files).map(([file, content]) =>
        typescript.addExtraLib(content, `file:///${file}`)
    )
    typescript.setDiagnosticsOptions({
        noSemanticValidation: false,
        noSyntaxValidation: false,
    })
}

/** Declarations the engine generated for the current revision (`.tx`). */
export function setGeneratedTypes(files: Readonly<Record<string, string>>) {
    for (const lib of generated) lib.dispose()
    generated = Object.entries(files).map(([file, content]) =>
        typescript.addExtraLib(content, `file:///${file}`)
    )
}

export { monaco }
