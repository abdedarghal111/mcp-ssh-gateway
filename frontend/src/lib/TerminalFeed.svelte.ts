/**
 * @file Terminal en vivo de una sesión vista desde el panel: si está abierta, si sudo espera, y lo que entra y sale.
 */

import type { TerminalListener } from './types.ts'

/** Envía un mensaje al backend por el WebSocket. */
export type SendMessage = (message: Record<string, unknown>) => void

/**
 * Estado y canal de la terminal de una sesión. El store le pasa los eventos del WebSocket y la
 * vista (xterm) se engancha con `attach` para pintar lo que llega y enviar lo que se teclea.
 */
export class TerminalFeed {
    readonly sessionId: string
    /** La terminal está abierta en el servidor. */
    connected = $state(false)
    /** Sudo está esperando la contraseña. */
    waitingForSudo = $state(false)
    readonly #send: SendMessage
    #view: TerminalListener | null = null

    constructor(sessionId: string, send: SendMessage) {
        this.sessionId = sessionId
        this.#send = send
    }

    /**
     * Engancha la vista que pinta la terminal y pide el historial, para no empezar en blanco.
     * @returns Función que la desengancha.
     */
    attach(view: TerminalListener): () => void {
        this.#view = view
        this.#requestHistory()
        return () => {
            if (this.#view === view) {
                this.#view = null
            }
        }
    }

    /** Tras reconectar el WebSocket se pide otra vez el historial: lo emitido entretanto se perdió. */
    resync(): void {
        if (this.#view) {
            this.#requestHistory()
        }
    }

    /** Envía lo que se teclea. */
    input(data: string): void {
        this.#send({ type: 'terminal:input', sessionId: this.sessionId, data })
    }

    /** Comunica el tamaño de la vista al PTY remoto. */
    resize(cols: number, rows: number): void {
        this.#send({ type: 'terminal:resize', sessionId: this.sessionId, cols, rows })
    }

    /** Cierra la conexión SSH sin cerrar la sesión. */
    close(): void {
        this.#send({ type: 'terminal:close', sessionId: this.sessionId })
    }

    /** Bytes nuevos que llegan del servidor. */
    receive(chunk: string): void {
        this.#view?.write(chunk)
    }

    /** Historial completo que guarda el backend. */
    restore(history: string): void {
        this.#view?.replace(history)
    }

    opened(): void {
        this.connected = true
    }

    closed(): void {
        this.connected = false
        this.waitingForSudo = false
    }

    #requestHistory(): void {
        this.#send({ type: 'terminal:attach', sessionId: this.sessionId })
    }
}
