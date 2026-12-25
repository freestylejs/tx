import {
    useCallback,
    useEffect,
    useMemo,
    useReducer,
    useRef,
    useState,
} from 'react'
import { tx } from '@tailwind-x/core'
import type {
    ClientMessage,
    FileMap,
    PreviewMessage,
} from '../shared/protocol.ts'
import { readEditorTypes, readPreviewMessage } from '../shared/protocol_read.ts'
import { Reader } from '../shared/reader.ts'
import { templateById } from '../shared/templates/index.ts'
import { Editor } from './components/Editor.js'
import { Files } from './components/Files.js'
import { type PendingShare, ShareGate } from './components/Gates.js'
import { Inspector } from './components/Inspector.js'
import { Preview } from './components/Preview.js'
import { TemplateStrip } from './components/TemplateStrip.js'
import { TopBar } from './components/TopBar.js'
import { notice } from './design/notice.js'
import {
    bar,
    chip,
    control,
    editorColumn,
    inspectorRow,
    surface,
    text,
} from './design/styles.js'
import { theme } from './design/theme.js'
import { type Connection, connect } from './lib/connection.js'
import { useLayout } from './lib/layout.js'
import {
    decodeProject,
    encodeProject,
    SHARE_MAX_BYTES,
    SHARE_WARN_BYTES,
} from './lib/share.js'
import {
    diagnosticsOf,
    initialState,
    latestRevision,
    reducer,
} from './lib/store.js'
import { setGeneratedTypes, setPackageTypes } from './monaco.js'

const PATCH_DELAY_MS = 250

function useSystemDark(): boolean {
    const query = useMemo(() => matchMedia('(prefers-color-scheme: dark)'), [])
    const [dark, setDark] = useState(query.matches)
    useEffect(() => {
        const update = () => setDark(query.matches)
        query.addEventListener('change', update)
        return () => query.removeEventListener('change', update)
    }, [query])
    return dark
}

export function Playground({
    token,
    onUnauthorized,
}: {
    readonly token: string
    readonly onUnauthorized: () => void
}) {
    const [state, dispatch] = useReducer(reducer, initialState)
    const connection = useRef<Connection | null>(null)
    const sent = useRef<FileMap>({})
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const [shareStatus, setShareStatus] = useState<string | null>(null)
    const [pendingTemplate, setPendingTemplate] = useState<string | null>(null)
    const [linkError, setLinkError] = useState<string | null>(null)
    const [layoutDismissed, setLayoutDismissed] = useState(false)
    const [pendingShare, setPendingShare] = useState<PendingShare | null>(null)
    const [reveal, setReveal] = useState<{
        file: string
        line: number
        nonce: number
    } | null>(null)
    const { layout, problem, panes, work, dragX, dragY } = useLayout()
    const systemDark = useSystemDark()
    const dark =
        state.uiMode === 'dark' || (state.uiMode === 'system' && systemDark)

    const send = useCallback(
        (message: ClientMessage) => connection.current?.send(message),
        []
    )

    const open = useCallback(
        (
            templateId: string,
            tailwind: string,
            files: FileMap,
            file: string
        ) => {
            if (timer.current) clearTimeout(timer.current)
            sent.current = files
            dispatch({
                type: 'project.load',
                templateId,
                tailwind,
                files,
                open: file,
            })
            send({ v: 1, type: 'session.open', tailwind, files })
        },
        [send]
    )

    useEffect(() => {
        const current = connect(token, {
            onOpen: () => dispatch({ type: 'connection', status: 'open' }),
            onMessage: (message) => {
                dispatch({ type: 'server', message })
                if (message.type !== 'hello') return
                void decodeProject(location.hash).then((decoded) => {
                    if (decoded?.ok) {
                        const shared = decoded
                        const tailwind = message.releases.some(
                            (entry) => entry.version === shared.project.tailwind
                        )
                            ? shared.project.tailwind
                            : message.defaultTailwind
                        const changed = [
                            ...Object.keys(shared.project.files),
                            ...shared.project.deleted,
                        ]
                        // A link's own files run on this machine, so they
                        // wait for the developer's consent.
                        if (changed.length > 0)
                            setPendingShare({
                                template: shared.project.template,
                                tailwind,
                                files: shared.files,
                                open: shared.project.open,
                                changed,
                                defaultTailwind: message.defaultTailwind,
                            })
                        else
                            open(
                                shared.project.template,
                                tailwind,
                                shared.files,
                                shared.project.open
                            )
                        return
                    }
                    // A fragment that is not a project is reported, then the
                    // first template opens.
                    if (decoded) setLinkError(decoded.reason)
                    const template = templateById('hello')
                    open(
                        template.id,
                        message.defaultTailwind,
                        template.files,
                        template.open
                    )
                })
            },
            onProtocolError: (message) =>
                dispatch({
                    type: 'console.push',
                    level: 'error',
                    text: `The server sent a frame the protocol does not define: ${message}`,
                }),
            onClose: (unauthorized) => {
                if (unauthorized) onUnauthorized()
                else dispatch({ type: 'connection', status: 'closed' })
            },
        })
        connection.current = current
        return () => current.close()
    }, [token, open, onUnauthorized])

    // Package declarations for the editor, per installed Tailwind release.
    useEffect(() => {
        if (state.session.status !== 'ready' || !state.tailwind) return
        let cancelled = false
        void fetch(
            `/api/types?tailwind=${encodeURIComponent(state.tailwind)}&token=${encodeURIComponent(token)}`
        )
            .then(async (response) => {
                if (!response.ok)
                    throw new Error(`package types: HTTP ${response.status}`)
                return readEditorTypes(
                    Reader.json(await response.text(), 'types')
                )
            })
            .then((types) => {
                if (!cancelled) setPackageTypes(types)
            })
            .catch((error: unknown) =>
                dispatch({
                    type: 'console.push',
                    level: 'error',
                    text:
                        error instanceof Error ? error.message : String(error),
                })
            )
        return () => {
            cancelled = true
        }
    }, [state.session.status, state.tailwind, token])

    useEffect(() => setGeneratedTypes(state.types), [state.types])

    // Console and HMR events from the preview, accepted only from its origin.
    useEffect(() => {
        const previewOrigin = state.session.previewUrl
            ? new URL(state.session.previewUrl).origin
            : null
        const listener = (event: MessageEvent<unknown>) => {
            if (event.origin !== previewOrigin) return
            let message: PreviewMessage
            try {
                message = readPreviewMessage(Reader.of(event.data, 'preview'))
            } catch (error) {
                dispatch({
                    type: 'console.push',
                    level: 'error',
                    text: `The preview posted a message the playground does not define: ${error instanceof Error ? error.message : String(error)}`,
                })
                return
            }
            if (message.kind === 'console')
                dispatch({
                    type: 'console.push',
                    level: message.level,
                    text: message.text,
                })
            else if (message.kind === 'hmr')
                dispatch({
                    type: 'console.push',
                    level: message.event === 'error' ? 'error' : 'hmr',
                    text: `${message.event} ${message.text}`,
                })
        }
        addEventListener('message', listener)
        return () => removeEventListener('message', listener)
    }, [state.session.previewUrl])

    const flush = useCallback(
        (files: FileMap) => {
            const changes: (
                | { file: string; content: string }
                | { file: string; deleted: true }
            )[] = []
            for (const [file, content] of Object.entries(files))
                if (sent.current[file] !== content)
                    changes.push({ file, content })
            for (const file of Object.keys(sent.current))
                if (!(file in files)) changes.push({ file, deleted: true })
            if (changes.length === 0) return
            sent.current = files
            send({ v: 1, type: 'files.patch', changes })
        },
        [send]
    )

    const latestFiles = useRef(state.files)
    latestFiles.current = state.files
    const schedule = useCallback(() => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(
            () => flush(latestFiles.current),
            PATCH_DELAY_MS
        )
    }, [flush])

    const onChange = useCallback(
        (file: string, content: string) => {
            if (latestFiles.current[file] === content) return
            latestFiles.current = { ...latestFiles.current, [file]: content }
            dispatch({ type: 'file.edit', file, content })
            schedule()
        },
        [schedule]
    )

    const template = templateById(state.templateId)
    const edited =
        Object.keys(template.files).some(
            (file) => state.files[file] !== template.files[file]
        ) || Object.keys(state.files).some((file) => !(file in template.files))

    const chooseTemplate = (id: string) => {
        if (edited) {
            setPendingTemplate(id)
            return
        }
        const next = templateById(id)
        open(next.id, state.tailwind, next.files, next.open)
        history.replaceState(null, '', location.pathname)
    }

    const share = async () => {
        const hash = await encodeProject({
            tailwind: state.tailwind,
            templateId: state.templateId,
            files: state.files,
            open: state.open,
            ...(state.engine
                ? {
                      engine: `${state.engine.commit}${state.engine.dirty ? '+changes' : ''}`,
                  }
                : {}),
        })
        if (hash.length > SHARE_MAX_BYTES) {
            setShareStatus('Too large for a link')
            setTimeout(() => setShareStatus(null), 3000)
            return
        }
        history.replaceState(null, '', `${location.pathname}#${hash}`)
        const link = `${location.origin}/#${hash}`
        try {
            await navigator.clipboard.writeText(link)
            setShareStatus(
                hash.length > SHARE_WARN_BYTES
                    ? 'Copied (long link)'
                    : 'Link copied'
            )
        } catch {
            setShareStatus('Link in address bar')
        }
        setTimeout(() => setShareStatus(null), 2500)
    }

    // The diagnostics at their source: a failure's (the revision stays as it
    // was) or the last committed revision's own.
    const latest = latestRevision(state.revisions)
    const diagnostics = diagnosticsOf(latest)
    const failed = latest?.status === 'failed'

    if (pendingShare)
        return (
            <ShareGate
                share={pendingShare}
                onRun={() => {
                    setPendingShare(null)
                    open(
                        pendingShare.template,
                        pendingShare.tailwind,
                        pendingShare.files,
                        pendingShare.open
                    )
                }}
                onDecline={() => {
                    const hello = templateById('hello')
                    setPendingShare(null)
                    history.replaceState(null, '', location.pathname)
                    open(
                        hello.id,
                        pendingShare.defaultTailwind,
                        hello.files,
                        hello.open
                    )
                }}
            />
        )

    return (
        <div {...theme.attrs(state.uiMode)} {...tx.props(surface.app)}>
            <TopBar
                state={state}
                shareStatus={shareStatus}
                onTemplate={chooseTemplate}
                onTailwind={(version) =>
                    open(state.templateId, version, state.files, state.open)
                }
                onShare={() => void share()}
                onMode={(mode) => dispatch({ type: 'uiMode', mode })}
            />
            <TemplateStrip templateId={state.templateId} />
            <div {...tx.props(surface.body)}>
                <aside {...tx.props(surface.rail)}>
                    <Files
                        state={state}
                        onOpen={(file) => dispatch({ type: 'file.open', file })}
                        onCreate={(file) => {
                            const content = file.endsWith('.css')
                                ? ''
                                : "import { tx } from '@tailwind-x/core'\n"
                            latestFiles.current = {
                                ...latestFiles.current,
                                [file]: content,
                            }
                            dispatch({ type: 'file.edit', file, content })
                            dispatch({ type: 'file.open', file })
                            schedule()
                        }}
                        onDelete={(file) => {
                            const { [file]: _removed, ...files } =
                                latestFiles.current
                            latestFiles.current = files
                            dispatch({ type: 'file.delete', file })
                            schedule()
                        }}
                        onShowTypes={() =>
                            dispatch({ type: 'tab', tab: 'types' })
                        }
                    />
                </aside>
                <div ref={work} {...tx.props(surface.work)}>
                    {pendingTemplate ? (
                        <div {...tx.props(notice.bar)} role="alert">
                            <span>
                                Replace your edits with the{' '}
                                {templateById(pendingTemplate).title} template?
                            </span>
                            <span {...tx.props(bar.spacer)} />
                            <button
                                type="button"
                                className={tx.className(control())}
                                onClick={() => setPendingTemplate(null)}
                            >
                                Keep editing
                            </button>
                            <button
                                type="button"
                                className={tx.className(
                                    control({ tone: 'primary' })
                                )}
                                onClick={() => {
                                    const next = templateById(pendingTemplate)
                                    setPendingTemplate(null)
                                    open(
                                        next.id,
                                        state.tailwind,
                                        next.files,
                                        next.open
                                    )
                                    history.replaceState(
                                        null,
                                        '',
                                        location.pathname
                                    )
                                }}
                            >
                                Replace
                            </button>
                        </div>
                    ) : null}
                    {problem !== null && !layoutDismissed ? (
                        <div {...tx.props(notice.bar)} role="alert">
                            <span>
                                The stored pane layout was ignored: {problem}
                            </span>
                            <span {...tx.props(bar.spacer)} />
                            <button
                                type="button"
                                className={tx.className(control())}
                                onClick={() => setLayoutDismissed(true)}
                            >
                                Dismiss
                            </button>
                        </div>
                    ) : null}
                    {linkError ? (
                        <div {...tx.props(notice.bar)} role="alert">
                            <span>
                                The shared link could not be read: {linkError}
                            </span>
                            <span {...tx.props(bar.spacer)} />
                            <button
                                type="button"
                                className={tx.className(control())}
                                onClick={() => setLinkError(null)}
                            >
                                Dismiss
                            </button>
                        </div>
                    ) : null}
                    {state.connection === 'closed' ? (
                        <div {...tx.props(notice.bar)} role="alert">
                            <span>
                                The playground server stopped. Restart it with
                                pnpm playground, then reload this page.
                            </span>
                        </div>
                    ) : null}
                    <div ref={panes} {...tx.props(surface.panes)}>
                        <section
                            aria-label="Editor"
                            {...tx.props(
                                surface.editorPane,
                                editorColumn.set(
                                    `${(layout.editor * 100).toFixed(2)}%`
                                )
                            )}
                        >
                            <div {...tx.props(bar.pane)}>
                                <span {...tx.props(text.monoBody)}>
                                    {state.open}
                                </span>
                                <span {...tx.props(bar.spacer)} />
                                {edited ? (
                                    <span className={tx.className(chip())}>
                                        edited
                                    </span>
                                ) : null}
                                {diagnostics.length > 0 ? (
                                    <span
                                        className={tx.className(
                                            chip({
                                                tone: failed
                                                    ? 'danger'
                                                    : 'warn',
                                            })
                                        )}
                                    >
                                        {diagnostics[0]?.code}
                                        {diagnostics.length > 1
                                            ? ` +${diagnostics.length - 1}`
                                            : ''}
                                    </span>
                                ) : null}
                            </div>
                            <div {...tx.props(surface.fill)}>
                                <Editor
                                    files={state.files}
                                    open={state.open}
                                    dark={dark}
                                    diagnostics={diagnostics}
                                    failed={failed}
                                    reveal={reveal}
                                    onChange={onChange}
                                />
                            </div>
                        </section>
                        {/* A pointer-only resize handle. */}
                        <div
                            {...tx.props(surface.splitterX)}
                            onPointerDown={dragX}
                        />
                        <section
                            aria-label="Preview"
                            {...tx.props(surface.previewPane)}
                        >
                            <Preview
                                state={state}
                                onViewport={(viewport) =>
                                    dispatch({ type: 'viewport', viewport })
                                }
                                onScheme={(scheme) =>
                                    dispatch({ type: 'scheme', scheme })
                                }
                                onReload={() =>
                                    dispatch({ type: 'preview.reload' })
                                }
                                onClearConsole={() =>
                                    dispatch({ type: 'console.clear' })
                                }
                            />
                        </section>
                    </div>
                    {/* A pointer-only resize handle. */}
                    <div
                        {...tx.props(surface.splitterY)}
                        onPointerDown={dragY}
                    />
                    <section
                        aria-label="Inspector"
                        {...tx.props(
                            surface.inspector,
                            inspectorRow.set(
                                `${Math.round(layout.inspector)}px`
                            )
                        )}
                    >
                        <Inspector
                            state={state}
                            dark={dark}
                            send={send}
                            onTab={(tab) => dispatch({ type: 'tab', tab })}
                            onReveal={(file, line) => {
                                dispatch({ type: 'file.open', file })
                                setReveal({ file, line, nonce: Date.now() })
                            }}
                        />
                    </section>
                </div>
            </div>
        </div>
    )
}
