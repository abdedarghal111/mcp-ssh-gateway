/**
 * @file Estado del panel: sesiones, pendientes y conexiones, al día con los eventos del WebSocket.
 */

import { GatewayApi } from './GatewayApi.ts'
import { GatewaySocket } from './GatewaySocket.ts'
import { Notifier } from './Notifier.ts'
import { SessionState, type DerivedStatus } from './SessionState.ts'
import { TerminalFeed } from './TerminalFeed.svelte.ts'
import type { Decision, GatewaySnapshot, PendingItem, PendingType, SavedData, SavedServer, Session, WsMessage } from './types.ts'

/** Texto de la notificación de escritorio para cada tipo de pendiente nuevo. */
const NOTICE_LABEL: Record<PendingType, string> = {
    session_request: 'nueva solicitud de sesión',
    join_session: 'la IA pide entrar en una sesión abierta',
    connect_server: 'intento de conexión al servidor',
    close_session: 'cierre de la sesión',
    disconnect_server: 'desconexión del servidor',
    run_command: 'nuevo comando pendiente',
    apply_file_edit: 'nueva edición de archivo pendiente',
    ssh_connect: 'el gateway necesita autenticarse por SSH',
    read_file: 'lectura de archivo',
    propose_file_edit: 'propuesta de edición de archivo',
    install_key: 'generando e instalando una clave SSH nueva',
}

/** Parte `#…` de la URL de la vista de servidores y claves; el id de una sesión nunca coincide, es un UUID. */
const SERVERS_VIEW = 'servidores'

/** Título de las notificaciones de escritorio. */
const NOTICE_TITLE = 'MCP Gateway'

/**
 * Estado reactivo del panel y acciones del operador. Las acciones REST no cambian el estado por sí mismas:
 * los cambios llegan siempre como eventos del WebSocket.
 */
export class GatewayStore {
    sessions: Session[] = $state([])
    pending: PendingItem[] = $state([])
    /** Servidores y claves guardados en disco. */
    saved: SavedData = $state({ servers: [], keys: [] })
    /** Los guardados y los que tienen clave en una sola lista, sin repetir y por orden alfabético. */
    readonly savedServers: SavedServer[] = $derived(
        [...new Set([...this.saved.servers, ...this.saved.keys.map((key) => key.server)])].sort().map((address) => ({
            address,
            saved: this.saved.servers.includes(address),
            key: this.saved.keys.find((key) => key.server === address),
        })),
    )
    error: string | null = $state(null)
    connected = $state(false)
    /** Sale de la URL (`#id`), para seguir en la misma sesión al recargar la página. */
    selectedSessionId: string | null = $state(window.location.hash.slice(1) || null)
    /** La vista de servidores y claves está abierta; ocupa en la URL el sitio del id de la sesión. */
    readonly showServers: boolean = $derived(this.selectedSessionId === SERVERS_VIEW)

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
    /**
     * Terminal de cada sesión. El mapa no necesita ser reactivo: cada terminal se crea una vez y su
     * estado (abierta, sudo esperando) sí lo es.
     */
    readonly #terminals = new Map<string, TerminalFeed>()

    /** Conecta con el backend y pide permiso para notificar. Devuelve la función que desconecta. */
    start(): () => void {
        this.#socket.connect()
        Notifier.requestPermission()
        return () => this.#socket.disconnect()
    }

    /** Terminal en vivo de una sesión; se crea la primera vez que se pide. */
    terminalOf(sessionId: string): TerminalFeed {
        let feed = this.#terminals.get(sessionId)
        if (!feed) {
            feed = new TerminalFeed(sessionId, (message) => this.#socket.send(message))
            this.#terminals.set(sessionId, feed)
        }
        return feed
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
        return SessionState.derive(session, items, this.terminalOf(session.id).connected)
    }

    /** Abre la vista de detalle de una sesión, o vuelve a la lista con `null`. */
    openSession(sessionId: string | null): void {
        this.selectedSessionId = sessionId
        const url = sessionId ? `#${sessionId}` : window.location.pathname + window.location.search
        window.history.replaceState(null, '', url)
    }

    /** Abre la vista de servidores y claves; se sale de ella con `openSession(null)`. */
    openServers(): void {
        this.openSession(SERVERS_VIEW)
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

    /**
     * Conecta con un servidor (`usuario@host:puerto`) en la sesión indicada o, sin ella, en una nueva
     * que queda abierta en pantalla para escribir la contraseña.
     */
    connectServer(address: string, sessionId?: string): Promise<void> {
        return this.#run(async () => {
            if (sessionId) {
                await GatewayApi.connectSession(sessionId, address)
            } else {
                this.openSession(await GatewayApi.openSession(address))
            }
        }, 'Error desconocido al conectar')
    }

    /** Cierra la sesión entera; el cambio llega con el evento `session:closed`. */
    closeSession(sessionId: string): Promise<void> {
        return this.#run(() => GatewayApi.closeSession(sessionId), 'Error desconocido al cerrar la sesión')
    }

    /** Lee los servidores y las claves guardados; una conexión ha podido crear una clave nueva. */
    loadSaved(): Promise<void> {
        return this.#updateSaved(() => GatewayApi.savedData())
    }

    /** Guarda una dirección `usuario@host:puerto`. */
    saveServer(address: string): Promise<void> {
        return this.#updateSaved(() => GatewayApi.saveServer(address))
    }

    /** Quita una dirección guardada. */
    removeServer(address: string): Promise<void> {
        return this.#updateSaved(() => GatewayApi.removeServer(address))
    }

    /** Borra claves SSH de este equipo; si una falla, se para y las anteriores ya no están en la lista. */
    removeKeys(files: string[]): Promise<void> {
        return this.#run(async () => {
            for (const file of files) {
                this.saved = await GatewayApi.removeKey(file)
            }
        }, 'Error desconocido al borrar las claves')
    }

    /** Ejecuta una acción sobre lo guardado y se queda con las listas que devuelve. */
    #updateSaved(action: () => Promise<SavedData>): Promise<void> {
        return this.#run(async () => {
            this.saved = await action()
        }, 'Error desconocido con los servidores guardados')
    }

    /** Ejecuta una acción y guarda su error para mostrarlo, en lugar del que hubiera de la anterior. */
    async #run(action: () => Promise<void>, fallback: string): Promise<void> {
        this.error = null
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
                this.terminalOf((message.payload as { sessionId: string }).sessionId).opened()
                break
            }
            case 'terminal:closed': {
                this.terminalOf((message.payload as { sessionId: string }).sessionId).closed()
                break
            }
            case 'terminal:data': {
                const { sessionId, chunk } = message.payload as { sessionId: string; chunk: string }
                this.terminalOf(sessionId).receive(chunk)
                break
            }
            case 'terminal:history': {
                const { sessionId, data } = message.payload as { sessionId: string; data: string }
                this.terminalOf(sessionId).restore(data)
                break
            }
            case 'sudo:prompt': {
                const { sessionId, host } = message.payload as { sessionId: string; host: string }
                this.terminalOf(sessionId).waitingForSudo = true
                Notifier.notifyIfAway(NOTICE_TITLE, `@${host} pide la contraseña de sudo: abre esa sesión para escribirla`)
                break
            }
            case 'sudo:answered': {
                this.terminalOf((message.payload as { sessionId: string }).sessionId).waitingForSudo = false
                break
            }
        }
    }

    /** Sustituye todo el estado por la foto que envía el backend al conectar. */
    #applySnapshot(snapshot: GatewaySnapshot): void {
        this.pending = snapshot.pending
        this.sessions = snapshot.sessions
        for (const feed of this.#terminals.values()) {
            feed.closed()
        }
        for (const connection of snapshot.connections) {
            const feed = this.terminalOf(connection.sessionId)
            feed.opened()
            feed.waitingForSudo = connection.waitingForSudo
        }
        // Tras una reconexión, la terminal abierta pide de nuevo el historial: se perdió lo emitido entretanto.
        for (const feed of this.#terminals.values()) {
            feed.resync()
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
