/**
 * @file Canal en tiempo real con el panel: cada evento llega al momento, sin sondeos.
 */

import type { IncomingMessage, Server as HttpServer } from 'node:http'
import { WebSocketServer, WebSocket, type RawData } from 'ws'
import type { ApprovalBus } from '../approval-bus.ts'
import type { OriginGuard } from '../lib/origin-guard.ts'
import { SessionManager } from '../session-manager.ts'
import type { SshClient } from '../ssh/ssh-client.ts'
import type { SshClientRegistry } from '../ssh/ssh-client-registry.ts'

/** Mensaje que manda el panel. */
interface ClientMessage {
    type?: string
    sessionId?: string
    data?: string
    cols?: number
    rows?: number
}

/**
 * Reenvía al panel los pendientes, las sesiones y los bytes de la terminal en vivo, y recibe lo que
 * la persona teclea en la terminal.
 */
export class WsServer {
    readonly #approvals: ApprovalBus
    readonly #sessions: SessionManager
    readonly #sshClients: SshClientRegistry
    readonly #originGuard: OriginGuard
    #wss: WebSocketServer | null = null

    constructor(approvals: ApprovalBus, sessions: SessionManager, sshClients: SshClientRegistry, originGuard: OriginGuard) {
        this.#approvals = approvals
        this.#sessions = sessions
        this.#sshClients = sshClients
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

        this.#approvals.on('pending:new', (item) => this.#broadcast('pending:new', item))
        this.#approvals.on('pending:resolved', (item) => this.#broadcast('pending:resolved', item))
        // Resultado real de la ejecución, separado de la decisión humana.
        this.#approvals.on('pending:updated', (item) => this.#broadcast('pending:updated', item))
        this.#sessions.on('session:new', (session) => this.#broadcast('session:new', SessionManager.toPublic(session)))
        this.#sessions.on('session:closed', (session) => this.#broadcast('session:closed', SessionManager.toPublic(session)))
        // P. ej. cuando connect_server elige el servidor y el panel tiene que mostrar el «@host».
        this.#sessions.on('session:updated', (session) => this.#broadcast('session:updated', SessionManager.toPublic(session)))

        this.#sshClients.on('created', (client) => this.#listenToClient(client))

        this.#wss.on('connection', (socket) => {
            // Quien se conecta ahora no ha visto los eventos anteriores: recibe el estado completo una vez.
            WsServer.#send(socket, 'snapshot', {
                pending: this.#approvals.list(),
                sessions: this.#sessions.list().map(SessionManager.toPublic),
                connections: this.#sshClients.listConnected().map((client) => ({
                    sessionId: client.sessionId,
                    host: client.hostName,
                    waitingForSudo: client.waitingForSudo,
                })),
            })
            socket.on('message', (raw) => this.#onMessage(socket, raw))
        })
    }

    /** Reenvía al panel los bytes y los avisos de una conexión SSH. */
    #listenToClient(client: SshClient): void {
        const sessionId = client.sessionId
        // Solo cuando la terminal está abierta de verdad: si la conexión falla, el panel no muestra nada.
        client.on('opened', () => this.#broadcast('terminal:opened', { sessionId, host: client.hostName }))
        client.on('data', (chunk) => this.#broadcast('terminal:data', { sessionId, chunk }))
        client.on('closed', () => this.#broadcast('terminal:closed', { sessionId }))
        client.on('sudo-prompt', () => this.#broadcast('sudo:prompt', { sessionId, host: client.hostName }))
        client.on('sudo-answered', () => this.#broadcast('sudo:answered', { sessionId }))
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
        const client = this.#sshClients.get(message.sessionId)

        if (message.type === 'terminal:attach') {
            // Quien abre la terminal (o recarga el panel) ve lo que ya había, no una pantalla vacía.
            if (client?.connected) {
                WsServer.#send(socket, 'terminal:history', { sessionId: message.sessionId, data: client.history })
            }
        } else if (message.type === 'terminal:input' && typeof message.data === 'string') {
            client?.write(message.data)
        } else if (message.type === 'terminal:resize' && typeof message.cols === 'number' && typeof message.rows === 'number') {
            client?.resize(message.cols, message.rows)
        } else if (message.type === 'terminal:close') {
            client?.disconnect()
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
