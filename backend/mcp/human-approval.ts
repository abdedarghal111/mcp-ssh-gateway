/**
 * @file Espera de la decisión humana y de los trabajos largos sin que el cliente MCP se rinda.
 */

import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js'
import type { ServerNotification, ServerRequest } from '@modelcontextprotocol/sdk/types.js'
import type { Decision, PendingAction } from '../pending-action.ts'
import type { Session } from '../session.ts'

/** Datos extra que el SDK pasa a cada tool: progreso, señal de cancelación… */
export type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>

/**
 * El cliente MCP corta cualquier llamada a los 60 s por defecto, y una aprobación humana puede
 * tardar minutos. Mientras se espera se envían notificaciones de progreso: si el cliente respeta
 * `resetTimeoutOnProgress` (el protocolo lo permite, no lo garantiza), no se corta antes de tiempo.
 */
export class HumanApproval {
    static readonly #PROGRESS_INTERVAL_MS = 15_000

    readonly #approvalTimeoutMs: number

    constructor(approvalTimeoutMs: number) {
        this.#approvalTimeoutMs = approvalTimeoutMs
    }

    /**
     * Espera la decisión sobre una acción. Si el cliente abandona la llamada, la acción se deniega
     * en lugar de quedarse esperando una respuesta que nadie leerá.
     * @param session Sesión que no debe cerrarse por inactividad mientras tanto; `request_access` aún no tiene.
     */
    async waitFor(action: PendingAction, session: Session | undefined, extra: ToolExtra, label: string): Promise<Decision> {
        // Abandonada antes de empezar a esperar: el evento «abort» ya no volverá a llegar.
        if (extra.signal.aborted) {
            action.deny()
            return 'denied'
        }
        const stopProgress = HumanApproval.#reportProgress(extra, `esperando aprobación humana: ${label}`, Math.round(this.#approvalTimeoutMs / 1000))
        const endWork = session?.beginWork()
        const onAbort = () => {
            action.deny()
        }
        extra.signal.addEventListener('abort', onAbort, { once: true })
        try {
            return await action.waitForDecision()
        } finally {
            stopProgress()
            endWork?.()
            extra.signal.removeEventListener('abort', onAbort)
        }
    }

    /**
     * Mantiene viva la llamada mientras dura un trabajo largo ya aprobado (conectar, ejecutar un
     * comando). El gateway no le pone tiempo límite a propósito: cuánto tarda es demasiado relativo.
     * @param session Sesión que no debe cerrarse por inactividad mientras tanto.
     */
    async keepAliveWhile<T>(work: Promise<T>, extra: ToolExtra, message: string, session: Session | undefined): Promise<T> {
        const stopProgress = HumanApproval.#reportProgress(extra, message)
        const endWork = session?.beginWork()
        try {
            return await work
        } finally {
            stopProgress()
            endWork?.()
        }
    }

    /**
     * Envía una notificación de progreso cada cierto tiempo, si el cliente la ha pedido.
     * @returns Función que detiene los envíos.
     */
    static #reportProgress(extra: ToolExtra, message: string, total?: number): () => void {
        const progressToken = extra._meta?.progressToken
        if (progressToken === undefined) {
            return () => undefined
        }
        let elapsedSeconds = 0
        const interval = setInterval(() => {
            elapsedSeconds += HumanApproval.#PROGRESS_INTERVAL_MS / 1000
            extra
                .sendNotification({
                    method: 'notifications/progress',
                    params: { progressToken, progress: elapsedSeconds, total, message },
                })
                .catch(() => undefined)
        }, HumanApproval.#PROGRESS_INTERVAL_MS)
        return () => clearInterval(interval)
    }
}
