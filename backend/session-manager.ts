/**
 * @file Registro de las sesiones de acceso que abre `request_access`: las crea, las encuentra y vigila su caducidad.
 */

import { EventEmitter } from 'node:events'
import { Session, type SessionHooks, type SessionLimits } from './session.ts'
import type { ServerConnection } from './ssh/server-connection.ts'

/** Eventos que emite el gestor de sesiones. */
export interface SessionEvents {
    'session:new': [Session]
    /** Cambio de datos, como el servidor elegido por `connect_server`. */
    'session:updated': [Session]
    'session:closed': [Session]
    /** Conexión nueva, para que el WebSocket se suscriba a ella en cuanto existe. */
    'session:connection': [Session, ServerConnection]
}

/**
 * Cada sesión gestiona sus propios límites y su conexión; el gestor solo las reúne y reenvía sus
 * cambios. Viven en memoria a propósito: reiniciar el proceso las invalida todas.
 */
export class SessionManager extends EventEmitter<SessionEvents> {
    static readonly #SWEEP_INTERVAL_MS = 15_000

    readonly #limits: SessionLimits
    readonly #hooks: SessionHooks
    readonly #byId = new Map<string, Session>()
    readonly #byToken = new Map<string, Session>()

    /** @param openConnection Crea la conexión de una sesión con el servidor que elija la IA. */
    constructor(limits: SessionLimits, openConnection: SessionHooks['openConnection']) {
        super()
        this.#limits = limits
        this.#hooks = {
            openConnection,
            onChange: (session, change) => {
                if (change === 'connection' && session.connection) {
                    this.emit('session:connection', session, session.connection)
                } else if (change === 'closed') {
                    this.emit('session:closed', session)
                } else {
                    this.emit('session:updated', session)
                }
            },
        }
        // El barrido cierra las sesiones vencidas aunque la IA no vuelva a llamar, para que el panel
        // se actualice solo. `unref()` evita que el temporizador mantenga vivo el proceso.
        setInterval(() => this.#sweep(), SessionManager.#SWEEP_INTERVAL_MS).unref()
    }

    /** Abre una sesión nueva con su token. */
    create(reason: string): Session {
        const session = new Session(reason, this.#limits, this.#hooks)
        this.#byId.set(session.id, session)
        this.#byToken.set(session.token, session)
        this.emit('session:new', session)
        return session
    }

    /**
     * Busca la sesión del token y descuenta una llamada.
     * @throws Error con el motivo, que se devuelve tal cual a la IA.
     */
    requireValid(token: string | undefined): Session {
        if (!token) {
            throw new Error('Falta el parámetro token. Llama a request_access primero.')
        }
        const session = this.#byToken.get(token)
        if (!session) {
            throw new Error('Sesión no encontrada o cerrada. Llama a request_access primero.')
        }
        session.consumeCall()
        return session
    }

    get(id: string): Session | undefined {
        return this.#byId.get(id)
    }

    /** Todas las sesiones, de la más reciente a la más antigua. */
    list(): Session[] {
        return Array.from(this.#byId.values()).sort((a, b) => b.createdAt - a.createdAt)
    }

    #sweep(): void {
        for (const session of this.#byId.values()) {
            session.expireIfDue()
        }
    }
}
