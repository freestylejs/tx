// The script the session worker injects into the preview page. It forwards
// console output, uncaught errors and Vite HMR events to the playground
// window, and only to the playground's own origin.
export function previewClientSource(uiOrigin: string): string {
    return `
const origin = ${JSON.stringify(uiOrigin)}
const post = (message) => {
  try { parent.postMessage({ source: 'tx-playground-preview', ...message }, origin) } catch {}
}
const text = (values) => values.map((value) => {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.stack || value.message
  try { return JSON.stringify(value) } catch { return String(value) }
}).join(' ')
for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
  const original = console[level].bind(console)
  console[level] = (...values) => { post({ kind: 'console', level, text: text(values) }); original(...values) }
}
addEventListener('error', (event) => post({ kind: 'console', level: 'error', text: text([event.error ?? event.message]) }))
addEventListener('unhandledrejection', (event) => post({ kind: 'console', level: 'error', text: 'Unhandled rejection: ' + text([event.reason]) }))
if (import.meta.hot) {
  import.meta.hot.on('vite:afterUpdate', (payload) => post({ kind: 'hmr', event: 'update', text: payload.updates.map((update) => update.path).join(', ') }))
  import.meta.hot.on('vite:beforeFullReload', (payload) => post({ kind: 'hmr', event: 'full-reload', text: payload.path ?? '*' }))
  import.meta.hot.on('vite:error', (payload) => post({ kind: 'hmr', event: 'error', text: payload.err.message }))
}
post({ kind: 'ready', href: location.href })
`
}
