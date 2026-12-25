import type { ClientMessage, ServerMessage } from '../../shared/protocol.ts'
import { readServerMessage } from '../../shared/protocol_read.ts'
import { Reader } from '../../shared/reader.ts'

const TOKEN_KEY = 'tx-playground-token'

/** The launch token: from `?token=` once, then from this browser's storage. */
export function launchToken(): string | null {
    const url = new URL(location.href)
    const fromUrl = url.searchParams.get('token')
    if (fromUrl) {
        try {
            localStorage.setItem(TOKEN_KEY, fromUrl)
        } catch {
            // Storage can be unavailable; the token still works for this load.
        }
        url.searchParams.delete('token')
        history.replaceState(null, '', url)
        return fromUrl
    }
    try {
        return localStorage.getItem(TOKEN_KEY)
    } catch {
        return null
    }
}

export function acceptToken(link: string): string | null {
    try {
        const token = new URL(link.trim()).searchParams.get('token')
        if (!token) return null
        localStorage.setItem(TOKEN_KEY, token)
        return token
    } catch {
        return null
    }
}

export interface Connection {
    send(message: ClientMessage): void
    close(): void
}

export function connect(
    token: string,
    handlers: {
        readonly onOpen: () => void
        readonly onMessage: (message: ServerMessage) => void
        /** A frame that is not a protocol message: reported, never dropped. */
        readonly onProtocolError: (message: string) => void
        readonly onClose: (unauthorized: boolean) => void
    }
): Connection {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(
        `${protocol}//${location.host}/ws?token=${encodeURIComponent(token)}`
    )
    let opened = false
    socket.addEventListener('open', () => {
        opened = true
        handlers.onOpen()
    })
    socket.addEventListener('message', (event) => {
        try {
            handlers.onMessage(
                readServerMessage(Reader.json(String(event.data), 'frame'))
            )
        } catch (error) {
            handlers.onProtocolError(
                error instanceof Error ? error.message : String(error)
            )
        }
    })
    socket.addEventListener('close', () => handlers.onClose(!opened))
    return {
        send(message) {
            if (socket.readyState === WebSocket.OPEN)
                socket.send(JSON.stringify(message))
        },
        close() {
            socket.close()
        },
    }
}
