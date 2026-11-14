/**
 * @file Registro de las acciones que pide la IA: las crea, las guarda y avisa de cada cambio.
 */

import { EventEmitter } from 'node:events'
import { PendingAction, type PendingInput } from './pending-action.ts'

/** Eventos que emite el bus. */
export interface ApprovalEvents {
    'pending:new': [PendingAction]
    /** Cambio de la decisión humana (aprobado, denegado o caducado). */
    'pending:resolved': [PendingAction]
    /** Resultado real de la ejecución, separado de la decisión. */
    'pending:updated': [PendingAction]
}

/**
 * Cada acción gestiona su propia decisión y su espera; el bus solo las reúne y reenvía sus cambios
 * por eventos, para que el WebSocket u otro canal se suscriba sin acoplarse a ellas.
 */
export class ApprovalBus extends EventEmitter<ApprovalEvents> {
    readonly #approvalTimeoutMs: number
    readonly #actions = new Map<string, PendingAction>()

    /** @param approvalTimeoutMs Cuánto se espera una decisión humana antes de darla por caducada. */
    constructor(approvalTimeoutMs: number) {
        super()
        this.#approvalTimeoutMs = approvalTimeoutMs
    }

    /** Crea una acción que espera la decisión humana. */
    create(input: PendingInput): PendingAction {
        return this.#add(input, 'pending')
    }

    /**
     * Crea una acción ya aprobada, para lo que no necesita decisión humana: se registra igual en el
     * panel para que todo quede a la vista.
     */
    createApproved(input: PendingInput): PendingAction {
        return this.#add(input, 'approved')
    }

    get(id: string): PendingAction | undefined {
        return this.#actions.get(id)
    }

    /** Todas las acciones, de la más antigua a la más reciente. */
    list(): PendingAction[] {
        return Array.from(this.#actions.values()).sort((a, b) => a.requestedAt - b.requestedAt)
    }

    /**
     * Deniega todo lo que una sesión tiene aún pendiente, p. ej. al cerrarse: así nadie puede
     * aprobar después algo de una sesión que ya no existe.
     */
    denyAllOf(sessionId: string): void {
        for (const action of this.#actions.values()) {
            if (action.sessionId === sessionId) {
                action.deny()
            }
        }
    }

    #add(input: PendingInput, status: 'pending' | 'approved'): PendingAction {
        const action = new PendingAction(input, status, this.#approvalTimeoutMs, (changed, change) => {
            this.emit(change === 'resolved' ? 'pending:resolved' : 'pending:updated', changed)
        })
        this.#actions.set(action.id, action)
        this.emit('pending:new', action)
        return action
    }
}
