/**
 * @file Sesiones de acceso que abre `request_access`: su token, su caducidad, su límite de llamadas
 * y los comandos aprobados «siempre».
 */

import { EventEmitter } from 'node:events'
import crypto from 'node:crypto'
import type { Config } from './config.ts'

export type SessionStatus = 'active' | 'closed'
export type ClosedReason = 'closed_by_tool' | 'closed_by_operator' | 'expired'

/** Sesión de acceso de la IA. */
export interface Session {
    id: string
    token: string
    reason: string
    /** Vacío hasta que `connect_server` conecta un servidor: lo elige la IA en ese momento. */
    host: string
    status: SessionStatus
    createdAt: number
    expiresAt: number
    callsRemaining: number
    lastUsedAt: number
    closedAt?: number
    /** Quién la cerró: la IA, la persona desde el panel o la caducidad. */
    closedReason?: ClosedReason
}

/** Sesión tal como sale hacia el panel: sin el token, que solo debe conocer la IA. */
export type PublicSession = Omit<Session, 'token'>

/** Eventos que emite el gestor de sesiones. */
export interface SessionEvents {
    'session:new': [Session]
    /** Cambio de datos, como el servidor elegido por `connect_server`. */
    'session:updated': [Session]
    'session:closed': [Session]
}

/**
 * Crea y valida las sesiones. Viven en memoria a propósito: reiniciar el proceso las invalida todas.
 * Las cerradas no se borran, para que el panel las siga mostrando en solo lectura.
 */
export class SessionManager extends EventEmitter<SessionEvents> {
    static readonly #SWEEP_INTERVAL_MS = 15_000

    readonly #config: Pick<Config, 'sessionTimeoutMs' | 'sessionMaxCalls' | 'sessionInactivityMs'>
    readonly #byToken = new Map<string, Session>()
    /**
     * Comandos aprobados «siempre» por sesión: se aprueban solos mientras la sesión siga abierta.
     * Nunca se guardan en disco.
     */
    readonly #alwaysApproved = new Map<string, Set<string>>()
    /** Trabajos en curso por sesión (esperando una aprobación o ejecutando algo). */
    readonly #busy = new Map<string, number>()

    constructor(config: Pick<Config, 'sessionTimeoutMs' | 'sessionMaxCalls' | 'sessionInactivityMs'>) {
        super()
        this.#config = config
        // El barrido cierra las sesiones vencidas aunque la IA no vuelva a llamar, para que el panel
        // se actualice solo. `unref()` evita que el temporizador mantenga vivo el proceso.
        setInterval(() => this.#sweep(), SessionManager.#SWEEP_INTERVAL_MS).unref()
    }

    /**
     * Copia de la sesión sin el token. Todo lo que sale hacia el panel pasa por aquí: con el token,
     * cualquiera que viera el panel podría llamar a los tools haciéndose pasar por la IA.
     */
    static toPublic({ token: _token, ...session }: Session): PublicSession {
        return session
    }

    /** Abre una sesión nueva con su token. */
    create(reason: string): Session {
        const now = Date.now()
        const session: Session = {
            id: crypto.randomUUID(),
            token: crypto.randomBytes(32).toString('base64url'),
            reason,
            host: '',
            status: 'active',
            createdAt: now,
            expiresAt: now + this.#config.sessionTimeoutMs,
            callsRemaining: this.#config.sessionMaxCalls,
            lastUsedAt: now,
        }
        this.#byToken.set(session.token, session)
        this.emit('session:new', session)
        return session
    }

    /**
     * Comprueba el token y descuenta una llamada. Cierra la sesión si ha caducado, lleva demasiado
     * tiempo inactiva o ha agotado sus llamadas.
     * @throws Error con el motivo, que se devuelve tal cual a la IA.
     */
    requireValid(token: string | undefined): Session {
        if (!token) {
            throw new Error('Falta el parámetro token. Llama a request_access primero.')
        }
        const session = this.#byToken.get(token)
        if (!session || session.status === 'closed') {
            throw new Error('Sesión no encontrada o cerrada. Llama a request_access primero.')
        }
        const now = Date.now()
        if (now > session.expiresAt) {
            this.#close(session, 'expired')
            throw new Error('Sesión expirada. Llama a request_access de nuevo.')
        }
        if (this.#isIdleTooLong(session, now)) {
            this.#close(session, 'expired')
            throw new Error('Sesión inactiva por demasiado tiempo. Llama a request_access de nuevo.')
        }
        if (session.callsRemaining <= 0) {
            this.#close(session, 'expired')
            throw new Error('Límite de llamadas de la sesión alcanzado. Llama a request_access de nuevo.')
        }
        session.callsRemaining--
        session.lastUsedAt = now
        return session
    }

    /**
     * Marca la sesión como ocupada mientras dura un trabajo largo: esperar a la persona o un comando
     * que tarda no es inactividad, y cerrar la sesión mataría el comando ya aprobado.
     * @returns Función que marca el final del trabajo.
     */
    beginWork(id: string): () => void {
        this.#busy.set(id, (this.#busy.get(id) ?? 0) + 1)
        let ended = false
        return () => {
            if (ended) {
                return
            }
            ended = true
            const remaining = (this.#busy.get(id) ?? 1) - 1
            if (remaining > 0) {
                this.#busy.set(id, remaining)
            } else {
                this.#busy.delete(id)
            }
            const session = this.get(id)
            if (session) {
                session.lastUsedAt = Date.now()
            }
        }
    }

    /** Guarda el servidor que `connect_server` ha conectado. */
    setHost(id: string, host: string): void {
        const session = this.get(id)
        if (!session) {
            return
        }
        session.host = host
        this.emit('session:updated', session)
    }

    /** Cierre explícito, pedido por la IA (`close_session`) o por la persona desde el panel. */
    close(id: string, reason: 'closed_by_tool' | 'closed_by_operator'): Session | undefined {
        const session = this.get(id)
        if (!session || session.status === 'closed') {
            return undefined
        }
        this.#close(session, reason)
        return session
    }

    /** Todas las sesiones, de la más reciente a la más antigua. */
    list(): Session[] {
        return Array.from(this.#byToken.values()).sort((a, b) => b.createdAt - a.createdAt)
    }

    get(id: string): Session | undefined {
        return Array.from(this.#byToken.values()).find((session) => session.id === id)
    }

    isAlwaysApproved(sessionId: string, command: string): boolean {
        return this.#alwaysApproved.get(sessionId)?.has(command) ?? false
    }

    /** Recuerda un comando exacto como aprobado «siempre» en esta sesión. */
    markAlwaysApproved(sessionId: string, command: string): void {
        let commands = this.#alwaysApproved.get(sessionId)
        if (!commands) {
            commands = new Set()
            this.#alwaysApproved.set(sessionId, commands)
        }
        commands.add(command)
    }

    #close(session: Session, reason: ClosedReason): void {
        session.status = 'closed'
        session.closedAt = Date.now()
        session.closedReason = reason
        this.#alwaysApproved.delete(session.id)
        this.emit('session:closed', session)
    }

    #sweep(): void {
        const now = Date.now()
        for (const session of this.#byToken.values()) {
            if (session.status !== 'active') {
                continue
            }
            if (now > session.expiresAt || this.#isIdleTooLong(session, now)) {
                this.#close(session, 'expired')
            }
        }
    }

    /** Sin trabajos en curso y sin llamadas desde hace más de lo permitido. */
    #isIdleTooLong(session: Session, now: number): boolean {
        if (this.#busy.has(session.id)) {
            return false
        }
        return now - session.lastUsedAt > this.#config.sessionInactivityMs
    }
}
