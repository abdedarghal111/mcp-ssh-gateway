/**
 * @file Petición de la contraseña SSH a la persona cuando no hay clave o el servidor la rechaza.
 *
 * La contraseña nunca se pide a la IA: se pide en el panel. Solo vive en la memoria de esta clase,
 * nunca se guarda en el pendiente (que viaja por WebSocket y por `/api/pending`), nunca se registra
 * en logs y nunca llega al modelo.
 */

import type { ApprovalBus, PendingItem } from './approval-bus.ts'
import { HostCache, type HostProfile } from './host-cache.ts'

/** Respuesta de la persona: la contraseña (y si quiere guardar una clave), o una negativa o caducidad. */
export type HostAuthOutcome = { method: 'password'; password: string; saveKey: boolean } | 'denied' | 'expired'

interface Waiter {
    resolve: (outcome: HostAuthOutcome) => void
    timeout: NodeJS.Timeout
}

/** Pide la contraseña de un servidor por el panel y espera la respuesta. */
export class HostAuth {
    readonly #approvals: ApprovalBus
    readonly #approvalTimeoutMs: number
    readonly #waiters = new Map<string, Waiter>()

    constructor(approvals: ApprovalBus, approvalTimeoutMs: number) {
        this.#approvals = approvals
        this.#approvalTimeoutMs = approvalTimeoutMs
        // Si la persona deniega con el botón genérico en lugar del formulario, también se desbloquea la espera.
        approvals.on('pending:resolved', (item) => this.#onResolved(item))
    }

    /**
     * Crea el pendiente `ssh_connect` y espera la contraseña.
     * @param keyDetail Qué se ha probado exactamente y qué ha pasado (ruta de la clave y error real),
     * nunca una paráfrasis genérica.
     */
    requestConnection(sessionId: string, host: HostProfile, keyDetail: string): Promise<HostAuthOutcome> {
        const item = this.#approvals.create({
            type: 'ssh_connect',
            sessionId,
            tool: 'ssh_connect',
            host: HostCache.label(host),
            detail: `${keyDetail} Se necesita la contraseña de ${HostCache.label(host)} para continuar.`,
            risk: 'medium',
        })

        return new Promise((resolve) => {
            const timeout = setTimeout(() => {
                this.#waiters.delete(item.id)
                this.#approvals.expire(item.id)
                resolve('expired')
            }, this.#approvalTimeoutMs)
            this.#waiters.set(item.id, { resolve, timeout })
        })
    }

    /**
     * Entrega la contraseña escrita en el panel. Llega por REST, nunca por MCP.
     * @returns `false` si el pendiente no existe o ya se ha resuelto.
     */
    submitPassword(id: string, password: string, saveKey: boolean): boolean {
        const waiter = this.#waiters.get(id)
        if (!waiter) {
            return false
        }
        clearTimeout(waiter.timeout)
        this.#waiters.delete(id)
        this.#approvals.resolve(id, 'approved')
        this.#approvals.attachOutcome(id, {
            output: saveKey
                ? 'Contraseña recibida: conectando y generando una clave nueva para no pedirla de nuevo.'
                : 'Contraseña recibida: conectando (no se guarda ninguna clave nueva).',
        })
        waiter.resolve({ method: 'password', password, saveKey })
        return true
    }

    #onResolved(item: PendingItem): void {
        if (item.type !== 'ssh_connect' || item.status !== 'denied') {
            return
        }
        const waiter = this.#waiters.get(item.id)
        if (!waiter) {
            return
        }
        clearTimeout(waiter.timeout)
        this.#waiters.delete(item.id)
        waiter.resolve('denied')
    }
}
