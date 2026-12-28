/**
 * @file Una acción pedida por la IA que se muestra en el panel: su decisión humana, su espera y su resultado real.
 */

import crypto from 'node:crypto'
import type { RiskLevel } from './risk-classifier.ts'

export type PendingType =
    | 'session_request'
    | 'join_session'
    | 'close_session'
    | 'connect_server'
    | 'disconnect_server'
    | 'run_command'
    | 'apply_file_edit'
    | 'ssh_connect'
    | 'read_file'
    | 'propose_file_edit'
    | 'install_key'
export type PendingStatus = 'pending' | 'approved' | 'denied' | 'expired'
export type Decision = Exclude<PendingStatus, 'pending'>

/** Lo que pasó de verdad al ejecutar una acción aprobada. */
export interface Outcome {
    output?: string
    exitCode?: number | null
    error?: string
    finishedAt: number
    /**
     * `false` indica un aviso de progreso (p. ej. «instalando la clave…»): la acción sigue en curso
     * y se puede cancelar. Si falta, el resultado se trata como final.
     */
    final?: boolean
}

/** Datos con los que se crea una acción. */
export interface PendingInput {
    type: PendingType
    /** Sesión a la que pertenece. `request_access` aún no tiene sesión cuando se crea. */
    sessionId?: string
    /** Nombre real del tool MCP invocado: se muestra siempre, sin depender de cómo lo describa la IA. */
    tool: string
    /** Servidor remoto al que apunta la acción, si lo hay. */
    host?: string
    detail: string
    diff?: string
    risk: RiskLevel
}

/** La acción tal como viaja al panel y a la IA. */
export interface PendingItem extends PendingInput {
    id: string
    requestedAt: number
    status: PendingStatus
    /** Por qué la denegó el operador, si lo escribió: la IA lo recibe para corregir lo que pide. */
    denyReason?: string
    /** Resultado real tras aprobarse; sin él, el panel solo vería «aprobado». */
    outcome?: Outcome
}

/** Qué ha cambiado: la decisión humana o el resultado de la ejecución. */
export type PendingChange = 'resolved' | 'updated'

/**
 * Acción con su ciclo completo. Solo cambia de estado una vez (de `pending` a una decisión) y avisa
 * de cada cambio a quien la creó, que lo reenvía al panel.
 */
export class PendingAction implements PendingInput {
    /** Tope del motivo de una denegación: es una nota para la IA, no un documento. */
    static readonly #MAX_REASON_LENGTH = 1000

    readonly id = crypto.randomUUID()
    readonly requestedAt = Date.now()
    readonly type: PendingType
    readonly sessionId?: string
    readonly tool: string
    readonly host?: string
    readonly detail: string
    readonly diff?: string
    readonly risk: RiskLevel
    #status: PendingStatus
    #denyReason: string | undefined
    #outcome: Outcome | undefined
    #decision: Promise<Decision> | null = null
    #settle: ((decision: Decision) => void) | null = null
    readonly #timeoutMs: number
    readonly #onChange: (action: PendingAction, change: PendingChange) => void

    /**
     * @param status `approved` para lo que no necesita decisión humana pero debe verse en el panel.
     * @param timeoutMs Cuánto se espera la decisión antes de darla por caducada.
     * @param onChange Recibe cada cambio de la acción.
     */
    constructor(
        input: PendingInput,
        status: 'pending' | 'approved',
        timeoutMs: number,
        onChange: (action: PendingAction, change: PendingChange) => void,
    ) {
        this.type = input.type
        this.sessionId = input.sessionId
        this.tool = input.tool
        this.host = input.host
        this.detail = input.detail
        this.diff = input.diff
        this.risk = input.risk
        this.#status = status
        this.#timeoutMs = timeoutMs
        this.#onChange = onChange
    }

    get status(): PendingStatus {
        return this.#status
    }

    get isPending(): boolean {
        return this.#status === 'pending'
    }

    get denyReason(): string | undefined {
        return this.#denyReason
    }

    get outcome(): Outcome | undefined {
        return this.#outcome
    }

    /**
     * Frase con el motivo de la denegación, lista para añadirla al mensaje que recibe la IA.
     * @returns Cadena vacía si el operador no escribió ningún motivo.
     */
    get denyReasonNote(): string {
        return this.#denyReason ? ` Motivo del operador: «${this.#denyReason}»` : ''
    }

    /** Aprueba la acción. @returns `false` si ya estaba decidida. */
    approve(): boolean {
        return this.#decide('approved')
    }

    /**
     * Deniega la acción.
     * @param reason Motivo opcional para la IA; se ignora si está vacío.
     * @returns `false` si ya estaba decidida.
     */
    deny(reason?: string): boolean {
        if (!this.isPending) {
            return false
        }
        const trimmed = reason?.trim().slice(0, PendingAction.#MAX_REASON_LENGTH)
        if (trimmed) {
            this.#denyReason = trimmed
        }
        return this.#decide('denied')
    }

    /** La da por caducada porque nadie respondió. @returns `false` si ya estaba decidida. */
    expire(): boolean {
        return this.#decide('expired')
    }

    /**
     * Espera la decisión humana; si nadie responde a tiempo, la acción caduca. Si ya está decidida,
     * devuelve esa decisión al momento, así no importa si alguien respondió antes de empezar a esperar.
     */
    waitForDecision(): Promise<Decision> {
        if (this.#status !== 'pending') {
            return Promise.resolve(this.#status)
        }
        if (!this.#decision) {
            this.#decision = new Promise((resolve) => {
                const timer = setTimeout(() => this.expire(), this.#timeoutMs)
                this.#settle = (decision) => {
                    clearTimeout(timer)
                    resolve(decision)
                }
            })
        }
        return this.#decision
    }

    /** Adjunta lo que pasó de verdad al ejecutarla, no solo que se aprobó. */
    attachOutcome(outcome: Omit<Outcome, 'finishedAt'>): void {
        this.#outcome = { ...outcome, finishedAt: Date.now() }
        this.#onChange(this, 'updated')
    }

    /** La acción tal como viaja por el WebSocket, la API y el tool `list_pending`. */
    toJSON(): PendingItem {
        return {
            id: this.id,
            requestedAt: this.requestedAt,
            type: this.type,
            sessionId: this.sessionId,
            tool: this.tool,
            host: this.host,
            detail: this.detail,
            diff: this.diff,
            risk: this.risk,
            status: this.#status,
            denyReason: this.#denyReason,
            outcome: this.#outcome,
        }
    }

    #decide(decision: Decision): boolean {
        if (!this.isPending) {
            return false
        }
        this.#status = decision
        this.#onChange(this, 'resolved')
        this.#settle?.(decision)
        return true
    }
}
