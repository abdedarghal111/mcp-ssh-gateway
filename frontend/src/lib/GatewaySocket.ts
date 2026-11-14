/**
 * @file Cliente WebSocket del panel, con reconexión automática.
 */

import type { WsMessage } from './types.ts'

/**
 * Conexión en tiempo real con el backend. El panel no hace sondeos: recibe cada evento (pendiente nuevo o
 * resuelto, sesión nueva, bytes de la terminal) en el momento en que se emite, y envía la entrada de la terminal.
 */
export class GatewaySocket {
    static readonly #MIN_DELAY_MS = 1000
    static readonly #MAX_DELAY_MS = 15_000

    #socket: WebSocket | null = null
    #closedByUs = false
    #retryTimer: ReturnType<typeof setTimeout> | null = null
    #retryDelay = GatewaySocket.#MIN_DELAY_MS
    readonly #onMessage: (message: WsMessage) => void
    readonly #onStatusChange: (connected: boolean) => void

    /**
     * @param onMessage Recibe cada mensaje válido del backend.
     * @param onStatusChange Recibe `true` al conectar y `false` al perder la conexión.
     */
    constructor(onMessage: (message: WsMessage) => void, onStatusChange: (connected: boolean) => void) {
        this.#onMessage = onMessage
        this.#onStatusChange = onStatusChange
    }

    /** Abre la conexión; si se cae, reintenta con una espera que se duplica hasta un máximo. */
    connect(): void {
        this.#closedByUs = false
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
        const socket = new WebSocket(`${protocol}//${window.location.host}/ws`)
        this.#socket = socket

        socket.addEventListener('open', () => {
            this.#retryDelay = GatewaySocket.#MIN_DELAY_MS
            this.#onStatusChange(true)
        })
        socket.addEventListener('message', (event) => {
            const message = GatewaySocket.#parse(event.data)
            if (message) {
                this.#onMessage(message)
            }
        })
        socket.addEventListener('close', () => {
            this.#onStatusChange(false)
            if (this.#closedByUs) {
                return
            }
            this.#retryTimer = setTimeout(() => this.connect(), this.#retryDelay)
            this.#retryDelay = Math.min(this.#retryDelay * 2, GatewaySocket.#MAX_DELAY_MS)
        })
        socket.addEventListener('error', () => {
            socket.close()
        })
    }

    /** Envía un mensaje si la conexión está abierta; si no, lo descarta. */
    send(message: Record<string, unknown>): void {
        if (this.#socket?.readyState === WebSocket.OPEN) {
            this.#socket.send(JSON.stringify(message))
        }
    }

    /** Cierra la conexión sin volver a intentarlo. */
    disconnect(): void {
        this.#closedByUs = true
        // Un reintento ya programado volvería a abrir la conexión después de cerrarla.
        if (this.#retryTimer) {
            clearTimeout(this.#retryTimer)
            this.#retryTimer = null
        }
        this.#socket?.close()
    }

    /** Interpreta un mensaje; descarta lo que no sea JSON válido. */
    static #parse(data: unknown): WsMessage | null {
        try {
            return JSON.parse(String(data)) as WsMessage
        } catch {
            return null
        }
    }
}
