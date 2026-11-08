/**
 * @file Espera de la decisión humana y de los trabajos largos sin que el cliente MCP se rinda.
 */

import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js'
import type { ServerNotification, ServerRequest } from '@modelcontextprotocol/sdk/types.js'
import type { ApprovalBus, Decision } from '../approval-bus.ts'

/** Datos extra que el SDK pasa a cada tool: progreso, señal de cancelación… */
export type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>

/**
 * El cliente MCP corta cualquier llamada a los 60 s por defecto, y una aprobación humana puede
 * tardar minutos. Mientras se espera se envían notificaciones de progreso: si el cliente respeta
 * `resetTimeoutOnProgress` (el protocolo lo permite, no lo garantiza), no se corta antes de tiempo.
 */
export class HumanApproval {
    static readonly #PROGRESS_INTERVAL_MS = 15_000

    readonly #approvals: ApprovalBus
    readonly #approvalTimeoutMs: number

    constructor(approvals: ApprovalBus, approvalTimeoutMs: number) {
        this.#approvals = approvals
        this.#approvalTimeoutMs = approvalTimeoutMs
    }

    /**
     * Espera la decisión sobre un pendiente. Si el cliente abandona la llamada, el pendiente se
     * deniega en lugar de quedarse esperando una respuesta que nadie leerá.
     */
    async waitFor(itemId: string, extra: ToolExtra, label: string): Promise<Decision> {
        const stopProgress = this.#reportProgress(extra, `esperando aprobación humana: ${label}`, Math.round(this.#approvalTimeoutMs / 1000))
        const onAbort = () => {
            this.#approvals.resolve(itemId, 'denied')
        }
        extra.signal.addEventListener('abort', onAbort, { once: true })
        try {
            return await this.#approvals.waitForDecision(itemId)
        } finally {
            stopProgress()
            extra.signal.removeEventListener('abort', onAbort)
        }
    }

    /**
     * Mantiene viva la llamada mientras dura un trabajo largo ya aprobado (conectar, instalar una
     * clave). El gateway no le pone tiempo límite a propósito: cuánto tarda es demasiado relativo.
     */
    async keepAliveWhile<T>(work: Promise<T>, extra: ToolExtra, message: string): Promise<T> {
        const stopProgress = this.#reportProgress(extra, message)
        try {
            return await work
        } finally {
            stopProgress()
        }
    }

    /**
     * Envía una notificación de progreso cada cierto tiempo, si el cliente la ha pedido.
     * @returns Función que detiene los envíos.
     */
    #reportProgress(extra: ToolExtra, message: string, total?: number): () => void {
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
