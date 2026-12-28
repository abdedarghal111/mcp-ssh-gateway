/**
 * @file Una sesión de acceso de la IA: su token, sus límites, sus comandos aprobados «siempre» y su conexión.
 */

import crypto from 'node:crypto'
import type { Config } from './config.ts'
import type { KnownHost } from './ssh/known-host.ts'
import type { ServerConnection } from './ssh/server-connection.ts'

export type SessionStatus = 'active' | 'closed'
export type ClosedReason = 'closed_by_tool' | 'closed_by_operator' | 'expired'
export type SessionLimits = Pick<Config, 'sessionTimeoutMs' | 'sessionMaxCalls' | 'sessionInactivityMs'>

/** Sesión tal como sale hacia el panel: sin el token, que solo debe conocer la IA. */
export interface PublicSession {
    id: string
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

/** Qué ha cambiado en la sesión. */
export type SessionChange = 'updated' | 'closed' | 'connection'

/** Lo que la sesión necesita de quien la crea. */
export interface SessionHooks {
    /** Crea la conexión con un servidor para esta sesión. */
    openConnection: (sessionId: string, host: KnownHost) => ServerConnection
    /** Recibe cada cambio, para avisar al panel. */
    onChange: (session: Session, change: SessionChange) => void
}

/**
 * Sesión de acceso. Cada una tiene su propia conexión, aunque dos sesiones apunten al mismo
 * servidor: no comparten terminal ni historial. Al cerrarse, cierra también su conexión.
 */
export class Session {
    readonly id = crypto.randomUUID()
    readonly token = crypto.randomBytes(32).toString('base64url')
    readonly reason: string
    readonly createdAt = Date.now()
    readonly expiresAt: number
    readonly #limits: SessionLimits
    readonly #hooks: SessionHooks
    #host = ''
    #status: SessionStatus = 'active'
    #callsRemaining: number
    #lastUsedAt = this.createdAt
    #closedAt: number | undefined
    #closedReason: ClosedReason | undefined
    /** Trabajos en curso (esperando una aprobación o ejecutando algo). */
    #busy = 0
    /** Comandos exactos aprobados «siempre»: se aprueban solos mientras siga abierta. Nunca se guardan en disco. */
    readonly #alwaysApproved = new Set<string>()
    #connection: ServerConnection | null = null
    #ownedByOperator = false

    constructor(reason: string, limits: SessionLimits, hooks: SessionHooks) {
        this.reason = reason
        this.expiresAt = this.createdAt + limits.sessionTimeoutMs
        this.#callsRemaining = limits.sessionMaxCalls
        this.#limits = limits
        this.#hooks = hooks
    }

    get host(): string {
        return this.#host
    }

    get status(): SessionStatus {
        return this.#status
    }

    get isActive(): boolean {
        return this.#status === 'active'
    }

    get callsRemaining(): number {
        return this.#callsRemaining
    }

    get closedReason(): ClosedReason | undefined {
        return this.#closedReason
    }

    /** La ha conectado la persona desde el panel: la IA no la cierra ni la desconecta sin su aprobación. */
    get ownedByOperator(): boolean {
        return this.#ownedByOperator
    }

    /** Marca la sesión como de la persona, hasta que se cierre. */
    claimForOperator(): void {
        this.#ownedByOperator = true
    }

    /** Conexión actual con el servidor, si se ha pedido alguna. */
    get connection(): ServerConnection | null {
        return this.#connection
    }

    /**
     * Descuenta una llamada. Cierra la sesión si ha caducado, lleva demasiado tiempo inactiva o ha
     * agotado sus llamadas (salvo, en este último caso, la de la persona).
     * @throws Error con el motivo, que se devuelve tal cual a la IA.
     */
    consumeCall(): void {
        if (!this.isActive) {
            throw new Error('Sesión no encontrada o cerrada. Llama a request_access primero.')
        }
        const now = Date.now()
        if (now > this.expiresAt) {
            this.close('expired')
            throw new Error('Sesión expirada. Llama a request_access de nuevo.')
        }
        if (this.#isIdleTooLong(now)) {
            this.close('expired')
            throw new Error('Sesión inactiva por demasiado tiempo. Llama a request_access de nuevo.')
        }
        if (this.#callsRemaining <= 0) {
            // La de la persona sigue abierta: si no, la IA podría cerrarla gastando sus llamadas.
            if (!this.#ownedByOperator) {
                this.close('expired')
            }
            throw new Error('Límite de llamadas de la sesión alcanzado. Llama a request_access de nuevo.')
        }
        this.#callsRemaining--
        this.#lastUsedAt = now
    }

    /** Cierra la sesión si ya ha vencido, aunque la IA no vuelva a llamar. */
    expireIfDue(): void {
        const now = Date.now()
        if (this.isActive && (now > this.expiresAt || this.#isIdleTooLong(now))) {
            this.close('expired')
        }
    }

    /**
     * Marca la sesión como ocupada mientras dura un trabajo largo: esperar a la persona o un comando
     * que tarda no es inactividad, y cerrar la sesión mataría el comando ya aprobado.
     * @returns Función que marca el final del trabajo; llamarla más de una vez no tiene efecto.
     */
    beginWork(): () => void {
        this.#busy++
        let ended = false
        return () => {
            if (ended) {
                return
            }
            ended = true
            this.#busy--
            this.#lastUsedAt = Date.now()
        }
    }

    isAlwaysApproved(command: string): boolean {
        return this.#alwaysApproved.has(command)
    }

    /** Recuerda un comando exacto como aprobado «siempre». */
    approveAlways(command: string): void {
        if (this.isActive) {
            this.#alwaysApproved.add(command)
        }
    }

    /**
     * Devuelve la conexión en marcha o crea una nueva con el servidor indicado. Una conexión cerrada
     * se sustituye, porque reutilizarla volvería al servidor anterior en lugar del que acaba de
     * elegir la IA. Una que aún está conectando no se sustituye: quedaría huérfana.
     * @throws Error si la sesión ya está cerrada: nadie cerraría después esa conexión.
     */
    connectionTo(host: KnownHost): ServerConnection {
        if (!this.isActive) {
            throw new Error('La sesión ya está cerrada: no se abre ninguna conexión nueva.')
        }
        const existing = this.#connection
        if (existing && (existing.connected || existing.connecting)) {
            return existing
        }
        this.#dropConnection()
        this.#connection = this.#hooks.openConnection(this.id, host)
        this.#hooks.onChange(this, 'connection')
        return this.#connection
    }

    /**
     * Conecta con el servidor y guarda su nombre, para que el panel muestre el «@host». Si ya había
     * una conexión en marcha, devuelve esa: su `hostName` dice a qué servidor va de verdad.
     */
    async connect(host: KnownHost): Promise<ServerConnection> {
        const connection = this.connectionTo(host)
        await connection.connect()
        this.#host = connection.hostName
        this.#hooks.onChange(this, 'updated')
        return connection
    }

    /**
     * Cierra la sesión y su conexión. Las cerradas no se borran, para que el panel las siga mostrando.
     * @returns `false` si ya estaba cerrada.
     */
    close(reason: ClosedReason): boolean {
        if (!this.isActive) {
            return false
        }
        this.#status = 'closed'
        this.#closedAt = Date.now()
        this.#closedReason = reason
        this.#alwaysApproved.clear()
        this.#connection?.disconnect()
        this.#hooks.onChange(this, 'closed')
        return true
    }

    /**
     * La sesión sin el token. Todo lo que sale hacia el panel pasa por aquí, también al convertirla
     * a JSON: con el token, cualquiera que viera el panel podría hacerse pasar por la IA.
     */
    toJSON(): PublicSession {
        return {
            id: this.id,
            reason: this.reason,
            host: this.#host,
            status: this.#status,
            createdAt: this.createdAt,
            expiresAt: this.expiresAt,
            callsRemaining: this.#callsRemaining,
            lastUsedAt: this.#lastUsedAt,
            closedAt: this.#closedAt,
            closedReason: this.#closedReason,
        }
    }

    /** Cierra y suelta la conexión anterior; quien la escuchaba ya no recibirá nada útil de ella. */
    #dropConnection(): void {
        this.#connection?.disconnect()
        this.#connection?.removeAllListeners()
        this.#connection = null
    }

    /** Sin trabajos en curso y sin llamadas desde hace más de lo permitido. */
    #isIdleTooLong(now: number): boolean {
        return this.#busy === 0 && now - this.#lastUsedAt > this.#limits.sessionInactivityMs
    }
}
