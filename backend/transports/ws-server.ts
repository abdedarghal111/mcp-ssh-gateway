/**
 * @file Canal en tiempo real con el panel: cada evento llega al momento, sin sondeos.
 */

import type { IncomingMessage, Server as HttpServer } from 'node:http'
import { WebSocketServer, WebSocket, type RawData } from 'ws'
import type { ApprovalBus } from '../approval-bus.ts'
import type { OriginGuard } from '../lib/origin-guard.ts'
import type { SessionManager } from '../session-manager.ts'
import type { ServerConnection } from '../ssh/server-connection.ts'

/** Mensaje que manda el panel. */
interface ClientMessage {
    type?: string
    sessionId?: string
    data?: string
    cols?: number
    rows?: number
}

/**
 * Reenvía al panel las acciones, las sesiones y los bytes de la terminal en vivo, y recibe lo que
 * la persona teclea en la terminal. Las acciones y las sesiones viajan con su `toJSON`, que deja
 * fuera lo que el panel no debe ver (el token de la sesión).
 */
export class WsServer {
    readonly #approvals: ApprovalBus
    readonly #sessions: SessionManager
    readonly #originGuard: OriginGuard
    #wss: WebSocketServer | null = null

    constructor(approvals: ApprovalBus, sessions: SessionManager, originGuard: OriginGuard) {
        this.#approvals = approvals
        this.#sessions = sessions
        this.#originGuard = originGuard
    }

    /** Escucha en `/ws` del servidor HTTP y se suscribe a todos los eventos. */
    attach(httpServer: HttpServer): void {
        // El upgrade a WebSocket no pasa por los middlewares de Express: el origen se comprueba aquí.
        this.#wss = new WebSocketServer({
            server: httpServer,
            path: '/ws',
            verifyClient: (info: { req: IncomingMessage }) => this.#originGuard.allows(info.req.headers),
        })

        this.#approvals.on('pending:new', (action) => this.#broadcast('pending:new', action))
        this.#approvals.on('pending:resolved', (action) => this.#broadcast('pending:resolved', action))
        // Resultado real de la ejecución, separado de la decisión humana.
        this.#approvals.on('pending:updated', (action) => this.#broadcast('pending:updated', action))
        this.#sessions.on('session:new', (session) => this.#broadcast('session:new', session))
        this.#sessions.on('session:closed', (session) => this.#broadcast('session:closed', session))
        // P. ej. cuando connect_server elige el servidor y el panel tiene que mostrar el «@host».
        this.#sessions.on('session:updated', (session) => this.#broadcast('session:updated', session))
        this.#sessions.on('session:connection', (_session, connection) => this.#listenToConnection(connection))

        this.#wss.on('connection', (socket) => {
            // Quien se conecta ahora no ha visto los eventos anteriores: recibe el estado completo una vez.
            const sessions = this.#sessions.list()
            WsServer.#send(socket, 'snapshot', {
                pending: this.#approvals.list(),
                sessions,
                connections: sessions.flatMap(({ connection }) => connection?.connected
                    ? [{ sessionId: connection.sessionId, host: connection.hostName, waitingForSudo: connection.waitingForSudo }]
                    : []),
            })
            socket.on('message', (raw) => this.#onMessage(socket, raw))
        })
    }

    /** Reenvía al panel los bytes y los avisos de una conexión SSH. */
    #listenToConnection(connection: ServerConnection): void {
        const { sessionId } = connection
        // Solo cuando la terminal está abierta de verdad: si la conexión falla, el panel no muestra nada.
        connection.on('opened', () => this.#broadcast('terminal:opened', { sessionId, host: connection.hostName }))
        connection.on('data', (chunk) => this.#broadcast('terminal:data', { sessionId, chunk }))
        connection.on('closed', () => this.#broadcast('terminal:closed', { sessionId }))
        connection.on('sudo-prompt', () => this.#broadcast('sudo:prompt', { sessionId, host: connection.hostName }))
        connection.on('sudo-answered', () => this.#broadcast('sudo:answered', { sessionId }))
    }

    #onMessage(socket: WebSocket, raw: RawData): void {
        let message: ClientMessage
        try {
            message = JSON.parse(raw.toString()) as ClientMessage
        } catch {
            return
        }
        if (!message.sessionId) {
            return
        }
        const connection = this.#sessions.get(message.sessionId)?.connection

        if (message.type === 'terminal:attach') {
            // Quien abre la terminal (o recarga el panel) ve lo que ya había, no una pantalla vacía.
            if (connection?.connected) {
                WsServer.#send(socket, 'terminal:history', { sessionId: message.sessionId, data: connection.history })
            }
        } else if (message.type === 'terminal:input' && typeof message.data === 'string') {
            connection?.write(message.data)
        } else if (message.type === 'terminal:resize' && typeof message.cols === 'number' && typeof message.rows === 'number') {
            connection?.resize(message.cols, message.rows)
        } else if (message.type === 'terminal:close') {
            connection?.disconnect()
        }
    }

    #broadcast(type: string, payload: unknown): void {
        if (!this.#wss) {
            return
        }
        for (const socket of this.#wss.clients) {
            WsServer.#send(socket, type, payload)
        }
    }

    static #send(socket: WebSocket, type: string, payload: unknown): void {
        if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type, payload }))
        }
    }
}
