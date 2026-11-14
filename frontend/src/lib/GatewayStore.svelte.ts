/**
 * @file Estado del panel: sesiones, pendientes y conexiones, al día con los eventos del WebSocket.
 */

import { SvelteSet } from 'svelte/reactivity'
import { GatewayApi } from './GatewayApi.ts'
import { GatewaySocket } from './GatewaySocket.ts'
import { Notifier } from './Notifier.ts'
import { SessionState, type DerivedStatus } from './SessionState.ts'
import type { Decision, GatewaySnapshot, PendingItem, PendingType, Session, TerminalListener, WsMessage } from './types.ts'

/** Texto de la notificación de escritorio para cada tipo de pendiente nuevo. */
const NOTICE_LABEL: Record<PendingType, string> = {
    session_request: 'nueva solicitud de sesión',
    connect_server: 'intento de conexión al servidor',
    disconnect_server: 'la IA se ha desconectado del servidor',
    run_command: 'nuevo comando pendiente',
    apply_file_edit: 'nueva edición de archivo pendiente',
    ssh_connect: 'el gateway necesita autenticarse por SSH',
    read_file: 'lectura de archivo',
    propose_file_edit: 'propuesta de edición de archivo',
    install_key: 'generando e instalando una clave SSH nueva',
}

/** Título de las notificaciones de escritorio. */
const NOTICE_TITLE = 'MCP Gateway'

/**
 * Estado reactivo del panel y acciones del operador. Las acciones REST no cambian el estado por sí mismas:
 * los cambios llegan siempre como eventos del WebSocket.
 */
export class GatewayStore {
    sessions: Session[] = $state([])
    pending: PendingItem[] = $state([])
    error: string | null = $state(null)
    connected = $state(false)
    /** Sale de la URL (`#id`), para seguir en la misma sesión al recargar la página. */
    selectedSessionId: string | null = $state(window.location.hash.slice(1) || null)
    readonly connectedSessionIds = new SvelteSet<string>()
    /** Sesiones cuya terminal tiene a sudo esperando la contraseña. */
    readonly sudoWaitingSessionIds = new SvelteSet<string>()

    /** Sesión abierta en la vista de detalle, si hay alguna. */
    readonly selectedSession: Session | null = $derived(
        this.sessions.find((session) => session.id === this.selectedSessionId) ?? null,
    )

    readonly #socket = new GatewaySocket(
        (message) => this.#handle(message),
        (connected) => {
            this.connected = connected
        },
    )
    readonly #terminalListeners = new Map<string, TerminalListener>()

    /** Conecta con el backend y pide permiso para notificar. Devuelve la función que desconecta. */
    start(): () => void {
        this.#socket.connect()
        Notifier.requestPermission()
        return () => this.#socket.disconnect()
    }

    /** Pendientes de una sesión, sin la solicitud que la abrió y por orden de llegada. */
    itemsOf(sessionId: string): PendingItem[] {
        return this.pending
            .filter((item) => item.sessionId === sessionId && item.type !== 'session_request')
            .sort((a, b) => a.requestedAt - b.requestedAt)
    }

    /** Estado visible de una sesión. */
    statusOf(session: Session): DerivedStatus {
        const items = this.pending.filter((item) => item.sessionId === session.id)
        return SessionState.derive(session, items, this.connectedSessionIds)
    }

    /** Abre la vista de detalle de una sesión, o vuelve a la lista con `null`. */
    openSession(sessionId: string | null): void {
        this.selectedSessionId = sessionId
        const url = sessionId ? `#${sessionId}` : window.location.pathname + window.location.search
        window.history.replaceState(null, '', url)
    }

    /** Resuelve un pendiente con la decisión del operador. */
    resolve(id: string, decision: Decision): Promise<void> {
        return this.#run(() => GatewayApi.resolvePending(id, decision), 'Error desconocido al resolver el pendiente')
    }

    /** Deniega un pendiente explicando por qué; el motivo puede ir vacío. */
    deny(id: string, reason: string): Promise<void> {
        return this.#run(() => GatewayApi.denyPending(id, reason), 'Error desconocido al denegar el pendiente')
    }

    /** Corta una ejecución en curso; no hay tiempo límite automático, así que se hace a mano. */
    cancel(id: string): Promise<void> {
        return this.#run(() => GatewayApi.cancelPending(id), 'Error desconocido al cancelar')
    }

    /** Envía la contraseña SSH que pide un pendiente `ssh_connect`. */
    sendSshPassword(id: string, password: string, saveKey: boolean): Promise<void> {
        return this.#run(
            () => GatewayApi.sendSshPassword(id, password, saveKey),
            'Error desconocido al enviar la contraseña',
        )
    }

    /** Cierra la sesión entera; el cambio llega con el evento `session:closed`. */
    closeSession(sessionId: string): Promise<void> {
        return this.#run(() => GatewayApi.closeSession(sessionId), 'Error desconocido al cerrar la sesión')
    }

    /** Cierra la conexión SSH de la sesión sin cerrar la sesión. */
    closeServer(sessionId: string): void {
        this.#socket.send({ type: 'terminal:close', sessionId })
    }

    /** Envía lo que se escribe en la terminal en vivo. */
    sendTerminalInput(sessionId: string, data: string): void {
        this.#socket.send({ type: 'terminal:input', sessionId, data })
    }

    /** Comunica el tamaño de la terminal en vivo al PTY remoto. */
    resizeTerminal(sessionId: string, cols: number, rows: number): void {
        this.#socket.send({ type: 'terminal:resize', sessionId, cols, rows })
    }

    /**
     * Recibe la terminal de una sesión: primero su historial y después los bytes nuevos. Devuelve la
     * función que deja de escuchar.
     */
    listenTerminal(sessionId: string, listener: TerminalListener): () => void {
        this.#terminalListeners.set(sessionId, listener)
        this.#socket.send({ type: 'terminal:attach', sessionId })
        return () => {
            if (this.#terminalListeners.get(sessionId) === listener) {
                this.#terminalListeners.delete(sessionId)
            }
        }
    }

    /** Ejecuta una acción y guarda su error para mostrarlo. */
    async #run(action: () => Promise<void>, fallback: string): Promise<void> {
        try {
            await action()
        } catch (err) {
            this.error = err instanceof Error ? err.message : fallback
        }
    }

    /** Aplica un mensaje del WebSocket al estado. */
    #handle(message: WsMessage): void {
        switch (message.type) {
            case 'snapshot': {
                this.#applySnapshot(message.payload as GatewaySnapshot)
                break
            }
            case 'pending:new': {
                const item = message.payload as PendingItem
                this.pending = GatewayStore.#upsert(this.pending, item)
                Notifier.notifyIfAway(NOTICE_TITLE, `${NOTICE_LABEL[item.type]}: ${item.detail}`)
                break
            }
            case 'pending:resolved':
            case 'pending:updated': {
                this.pending = GatewayStore.#upsert(this.pending, message.payload as PendingItem)
                break
            }
            case 'session:new':
            case 'session:updated':
            case 'session:closed': {
                this.sessions = GatewayStore.#upsert(this.sessions, message.payload as Session)
                break
            }
            case 'terminal:opened': {
                this.connectedSessionIds.add((message.payload as { sessionId: string }).sessionId)
                break
            }
            case 'terminal:closed': {
                const { sessionId } = message.payload as { sessionId: string }
                this.connectedSessionIds.delete(sessionId)
                this.sudoWaitingSessionIds.delete(sessionId)
                break
            }
            case 'terminal:data': {
                const { sessionId, chunk } = message.payload as { sessionId: string; chunk: string }
                this.#terminalListeners.get(sessionId)?.write(chunk)
                break
            }
            case 'terminal:history': {
                const { sessionId, data } = message.payload as { sessionId: string; data: string }
                this.#terminalListeners.get(sessionId)?.replace(data)
                break
            }
            case 'sudo:prompt': {
                const { sessionId, host } = message.payload as { sessionId: string; host: string }
                this.sudoWaitingSessionIds.add(sessionId)
                Notifier.notifyIfAway(NOTICE_TITLE, `@${host} pide la contraseña de sudo: abre esa sesión para escribirla`)
                break
            }
            case 'sudo:answered': {
                this.sudoWaitingSessionIds.delete((message.payload as { sessionId: string }).sessionId)
                break
            }
        }
    }

    /** Sustituye todo el estado por la foto que envía el backend al conectar. */
    #applySnapshot(snapshot: GatewaySnapshot): void {
        this.pending = snapshot.pending
        this.sessions = snapshot.sessions
        this.connectedSessionIds.clear()
        this.sudoWaitingSessionIds.clear()
        for (const connection of snapshot.connections) {
            this.connectedSessionIds.add(connection.sessionId)
            if (connection.waitingForSudo) {
                this.sudoWaitingSessionIds.add(connection.sessionId)
            }
        }
        // Tras una reconexión, la terminal abierta pide de nuevo el historial: se perdió lo emitido entretanto.
        for (const sessionId of this.#terminalListeners.keys()) {
            this.#socket.send({ type: 'terminal:attach', sessionId })
        }
    }

    /** Devuelve la lista con el elemento añadido o sustituido por su id. */
    static #upsert<T extends { id: string }>(list: T[], item: T): T[] {
        if (!list.some((existing) => existing.id === item.id)) {
            return [...list, item]
        }
        return list.map((existing) => (existing.id === item.id ? item : existing))
    }
}
