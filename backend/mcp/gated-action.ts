/**
 * @file Ciclo completo de una acción de la IA: aprobación humana, ejecución y resultado en el panel.
 */

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { ApprovalBus } from '../approval-bus.ts'
import { ErrorMessage } from '../lib/error-message.ts'
import type { Outcome, PendingAction, PendingType } from '../pending-action.ts'
import type { RiskLevel } from '../risk-classifier.ts'
import type { Session } from '../session.ts'
import type { HumanApproval, ToolExtra } from './human-approval.ts'
import { ToolResult } from './tool-result.ts'

/** Qué se pide y cómo se le cuenta a la IA cada salida posible. */
export interface GatedRequest {
    /** Tool MCP invocado. */
    tool: string
    type: PendingType
    /** Sesión que la pide; `request_access` aún no tiene. */
    session?: Session
    /** Servidor al que apunta; por defecto, el de la sesión. */
    host?: string
    detail: string
    diff?: string
    risk: RiskLevel
    /**
     * Cómo se pide la aprobación humana. Sin ella, la acción se aprueba sola (solo lectura, o un
     * comando aprobado «siempre»), pero se ve igual en el panel.
     */
    approval?: ApprovalTexts
    /** Mensaje de progreso mientras se ejecuta; sin él, el trabajo se da por corto. */
    progress?: string
    /** Comienzo del mensaje a la IA si falla al ejecutarse; le sigue el error real. */
    failed: string
}

/** Textos de la espera y de sus salidas sin aprobación. */
export interface ApprovalTexts {
    /** Qué se espera, para el progreso que recibe el cliente MCP. */
    waiting: string
    /** Mensaje a la IA si se deniega; se le añade el motivo del operador. */
    denied: string
    /** Mensaje a la IA si nadie responde a tiempo. */
    expired: string
}

/** Lo que devuelve el trabajo de una acción aprobada. */
export interface WorkResult {
    /** Texto que recibe la IA. */
    text: string
    /** Resultado que ve el panel; por defecto, el mismo texto. `null` para no adjuntar ninguno. */
    outcome?: Omit<Outcome, 'finishedAt'> | null
}

/**
 * Pasa cada acción por el mismo camino, así ningún tool puede saltarse la aprobación ni olvidar el
 * resultado en el panel: nada con efecto se ejecuta sin aprobación humana.
 */
export class GatedAction {
    readonly #approvals: ApprovalBus
    readonly #humanApproval: HumanApproval

    constructor(approvals: ApprovalBus, humanApproval: HumanApproval) {
        this.#approvals = approvals
        this.#humanApproval = humanApproval
    }

    /**
     * Crea la acción, espera la decisión y, solo si se aprueba, ejecuta el trabajo.
     * @param work Recibe la acción, p. ej. para que cancelarla en el panel corte justo ese trabajo.
     */
    async run(request: GatedRequest, extra: ToolExtra, work: (action: PendingAction) => Promise<WorkResult>): Promise<CallToolResult> {
        const { session } = request
        const input = {
            type: request.type,
            sessionId: session?.id,
            tool: request.tool,
            host: request.host ?? session?.host,
            detail: request.detail,
            diff: request.diff,
            risk: request.risk,
        }

        const { approval } = request
        const action = approval ? this.#approvals.create(input) : this.#approvals.createApproved(input)
        if (approval) {
            const decision = await this.#humanApproval.waitFor(action, session, extra, approval.waiting)
            if (decision !== 'approved') {
                return ToolResult.error(decision === 'denied' ? `${approval.denied}${action.denyReasonNote}` : approval.expired)
            }
        }

        try {
            const running = work(action)
            const result = request.progress
                ? await this.#humanApproval.keepAliveWhile(running, extra, request.progress, session)
                : await running
            if (result.outcome !== null) {
                action.attachOutcome(result.outcome ?? { output: result.text })
            }
            return ToolResult.text(result.text)
        } catch (err) {
            const message = ErrorMessage.of(err)
            action.attachOutcome({ error: message })
            return ToolResult.error(`${request.failed}: ${message}`)
        }
    }

    /** Muestra en el panel un comando bloqueado por política, que nunca se ejecuta. */
    block(request: Pick<GatedRequest, 'tool' | 'type' | 'session' | 'detail'>): void {
        const action = this.#approvals.createApproved({
            type: request.type,
            sessionId: request.session?.id,
            tool: request.tool,
            host: request.session?.host,
            detail: request.detail,
            risk: 'blocked',
        })
        // Con su resultado final, el panel no lo muestra como «ejecutando».
        action.attachOutcome({ error: 'Bloqueado por política de seguridad: no se ha ejecutado.' })
    }
}
