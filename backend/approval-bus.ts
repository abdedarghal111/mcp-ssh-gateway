/**
 * @file Bus de aprobaciones: los pendientes que la IA genera, sus estados, su resultado real
 * y la espera de la decisión humana.
 */

import { EventEmitter } from 'node:events'
import crypto from 'node:crypto'
import type { RiskLevel } from './risk-classifier.ts'

export type PendingType =
    | 'session_request'
    | 'connect_server'
    | 'disconnect_server'
    | 'run_command'
    | 'apply_file_edit'
    | 'ssh_connect'
    | 'read_file'
    | 'propose_file_edit'
    | 'install_key'
export type PendingStatus = 'pending' | 'approved' | 'denied' | 'expired'
export type Decision = 'approved' | 'denied' | 'expired'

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

/** Una acción que la IA ha pedido y que se muestra en el panel. */
export interface PendingItem {
    id: string
    type: PendingType
    /** Sesión a la que pertenece. `request_access` aún no tiene sesión cuando se crea su pendiente. */
    sessionId?: string
    /** Nombre real del tool MCP invocado: se muestra siempre, sin depender de cómo lo describa la IA. */
    tool: string
    /** Servidor remoto al que apunta la acción, si lo hay. */
    host?: string
    detail: string
    diff?: string
    risk: RiskLevel
    requestedAt: number
    status: PendingStatus
    /** Por qué lo denegó el operador, si lo escribió: la IA lo recibe para corregir lo que pide. */
    denyReason?: string
    /** Resultado real tras aprobarse; sin él, el panel solo vería «aprobado». */
    outcome?: Outcome
}

/** Datos con los que se crea un pendiente. */
export type PendingInput = Pick<PendingItem, 'type' | 'sessionId' | 'tool' | 'host' | 'detail' | 'diff' | 'risk'>

/** Eventos que emite el bus. */
export interface ApprovalEvents {
    'pending:new': [PendingItem]
    /** Cambio de la decisión humana (aprobado, denegado o caducado). */
    'pending:resolved': [PendingItem]
    /** Resultado real de la ejecución, separado de la decisión. */
    'pending:updated': [PendingItem]
}

interface Waiter {
    resolve: (decision: Decision) => void
    timeout: NodeJS.Timeout
}

/**
 * Guarda los pendientes y avisa de cada cambio por eventos, para que el WebSocket u otro canal
 * se suscriba sin acoplarse a esta clase.
 */
export class ApprovalBus extends EventEmitter<ApprovalEvents> {
    /** Tope del motivo de una denegación: es una nota para la IA, no un documento. */
    static readonly #MAX_REASON_LENGTH = 1000

    readonly #approvalTimeoutMs: number
    readonly #items = new Map<string, PendingItem>()
    readonly #waiters = new Map<string, Waiter>()

    /** @param approvalTimeoutMs Cuánto se espera una decisión humana antes de darla por caducada. */
    constructor(approvalTimeoutMs: number) {
        super()
        this.#approvalTimeoutMs = approvalTimeoutMs
    }

    /** Crea un pendiente que espera la decisión humana. */
    create(input: PendingInput): PendingItem {
        return this.#add(input, 'pending')
    }

    /**
     * Crea un pendiente ya aprobado, para lo que no necesita decisión humana: se registra igual
     * en el panel para que todo quede a la vista.
     */
    createApproved(input: PendingInput): PendingItem {
        return this.#add(input, 'approved')
    }

    /** Espera la decisión humana; si nadie responde a tiempo, el pendiente caduca. */
    waitForDecision(id: string): Promise<Decision> {
        return new Promise((resolve) => {
            const timeout = setTimeout(() => {
                this.expire(id)
                this.#waiters.delete(id)
                resolve('expired')
            }, this.#approvalTimeoutMs)
            this.#waiters.set(id, { resolve, timeout })
        })
    }

    /**
     * Aprueba o deniega un pendiente y desbloquea a quien lo esperaba. Devuelve `undefined` si no está pendiente.
     * @param reason Motivo opcional de una denegación; se ignora si está vacío o si se aprueba.
     */
    resolve(id: string, status: 'approved' | 'denied', reason?: string): PendingItem | undefined {
        const item = this.#items.get(id)
        if (!item || item.status !== 'pending') {
            return undefined
        }
        item.status = status
        const trimmed = reason?.trim().slice(0, ApprovalBus.#MAX_REASON_LENGTH)
        if (status === 'denied' && trimmed) {
            item.denyReason = trimmed
        }
        this.emit('pending:resolved', item)

        const waiter = this.#waiters.get(id)
        if (waiter) {
            clearTimeout(waiter.timeout)
            this.#waiters.delete(id)
            waiter.resolve(status)
        }
        return item
    }

    /**
     * Frase con el motivo de la denegación, lista para añadirla al mensaje que recibe la IA.
     * @returns Cadena vacía si el operador no escribió ningún motivo.
     */
    denyReasonNote(id: string): string {
        const reason = this.#items.get(id)?.denyReason
        return reason ? ` Motivo del operador: «${reason}»` : ''
    }

    /**
     * Deniega todo lo que una sesión tiene aún pendiente, p. ej. al cerrarse: así nadie puede
     * aprobar después algo de una sesión que ya no existe.
     */
    denyAllOf(sessionId: string): void {
        for (const item of this.#items.values()) {
            if (item.sessionId === sessionId && item.status === 'pending') {
                this.resolve(item.id, 'denied')
            }
        }
    }

    /** Marca un pendiente como caducado; lo usan también las esperas propias (ver `HostAuth`). */
    expire(id: string): PendingItem | undefined {
        const item = this.#items.get(id)
        if (!item || item.status !== 'pending') {
            return undefined
        }
        item.status = 'expired'
        this.emit('pending:resolved', item)
        return item
    }

    /** Adjunta lo que pasó de verdad al ejecutar la acción, no solo que se aprobó. */
    attachOutcome(id: string, outcome: Omit<Outcome, 'finishedAt'>): PendingItem | undefined {
        const item = this.#items.get(id)
        if (!item) {
            return undefined
        }
        item.outcome = { ...outcome, finishedAt: Date.now() }
        this.emit('pending:updated', item)
        return item
    }

    /** Todos los pendientes, del más antiguo al más reciente. */
    list(): PendingItem[] {
        return Array.from(this.#items.values()).sort((a, b) => a.requestedAt - b.requestedAt)
    }

    get(id: string): PendingItem | undefined {
        return this.#items.get(id)
    }

    #add(input: PendingInput, status: PendingStatus): PendingItem {
        const item: PendingItem = { id: crypto.randomUUID(), requestedAt: Date.now(), status, ...input }
        this.#items.set(item.id, item)
        this.emit('pending:new', item)
        return item
    }
}
