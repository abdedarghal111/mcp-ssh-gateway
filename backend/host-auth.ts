/**
 * @file Petición de la contraseña SSH a la persona cuando no hay clave o el servidor la rechaza.
 *
 * La contraseña nunca se pide a la IA: se pide en el panel. Solo vive en la memoria de esta clase el
 * instante que va del formulario a la conexión; nunca se guarda en la acción (que viaja por
 * WebSocket y por `/api/pending`), nunca se registra en logs y nunca llega al modelo.
 */

import type { ApprovalBus } from './approval-bus.ts'
import type { KnownHost } from './ssh/known-host.ts'

/** Lo que escribió la persona en el formulario. */
export interface HostCredentials {
    password: string
    /** Si quiere generar e instalar una clave para no volver a escribirla. */
    saveKey: boolean
}

/** Respuesta de la persona: la contraseña, o una negativa o caducidad. */
export type HostAuthOutcome = ({ method: 'password' } & HostCredentials) | 'denied' | 'expired'

/** Pide la contraseña de un servidor por el panel y espera la respuesta. */
export class HostAuth {
    readonly #approvals: ApprovalBus
    /** Contraseñas recibidas que aún no ha recogido la conexión que las pidió. */
    readonly #received = new Map<string, HostCredentials>()

    constructor(approvals: ApprovalBus) {
        this.#approvals = approvals
    }

    /**
     * Crea la acción `ssh_connect` y espera la contraseña. Denegar con el botón genérico, en vez de
     * con el formulario, también la desbloquea: la espera es la de la propia acción.
     * @param keyDetail Qué se ha probado exactamente y qué ha pasado (ruta de la clave y error real),
     * nunca una paráfrasis genérica.
     */
    async requestConnection(sessionId: string, host: KnownHost, keyDetail: string): Promise<HostAuthOutcome> {
        const action = this.#approvals.create({
            type: 'ssh_connect',
            sessionId,
            tool: 'ssh_connect',
            host: host.label,
            detail: `${keyDetail} Se necesita la contraseña de ${host.label} para continuar.`,
            risk: 'medium',
        })
        const decision = await action.waitForDecision()
        const credentials = this.#received.get(action.id)
        this.#received.delete(action.id)
        if (decision !== 'approved') {
            return decision
        }
        // Aprobada sin pasar por el formulario: no hay contraseña con la que conectar.
        return credentials ? { method: 'password', ...credentials } : 'denied'
    }

    /**
     * Entrega la contraseña escrita en el panel. Llega por REST, nunca por MCP.
     * @returns `false` si la acción no existe, no es una petición de contraseña o ya se ha resuelto.
     */
    submitPassword(id: string, credentials: HostCredentials): boolean {
        const action = this.#approvals.get(id)
        if (action?.type !== 'ssh_connect' || !action.isPending) {
            return false
        }
        this.#received.set(id, credentials)
        action.approve()
        action.attachOutcome({
            output: credentials.saveKey
                ? 'Contraseña recibida: conectando y generando una clave nueva para no pedirla de nuevo.'
                : 'Contraseña recibida: conectando (no se guarda ninguna clave nueva).',
        })
        return true
    }
}
