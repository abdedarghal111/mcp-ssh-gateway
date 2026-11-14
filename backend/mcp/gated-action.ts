/**
 * @file Ciclo completo de una acción de la IA: aprobación humana, ejecución, resultado en el panel y auditoría.
 */

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { ApprovalBus } from '../approval-bus.ts'
import type { AuditAction, AuditLog } from '../audit-log.ts'
import { ErrorMessage } from '../lib/error-message.ts'
import type { Outcome, PendingAction, PendingType } from '../pending-action.ts'
import type { RiskLevel } from '../risk-classifier.ts'
import type { Session } from '../session.ts'
import type { HumanApproval, ToolExtra } from './human-approval.ts'
import { ToolResult } from './tool-result.ts'

/** Qué se pide y cómo se le cuenta a la IA cada salida posible. */
export interface GatedRequest {
    /** Tool MCP invocado; también es el tipo de acción en la auditoría. */
    tool: AuditAction
    type: PendingType
    /** Sesión que la pide; `request_access` aún no tiene. */
    session?: Session
    /** Servidor al que apunta; por defecto, el de la sesión. */
    host?: string
    detail: string
    /** Detalle que se guarda en la auditoría; por defecto, `detail`. */
    auditDetail?: string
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
    /** Resumen para la auditoría; por defecto, el mismo texto. */
    audit?: string
    /** Token de la sesión que la acción acaba de abrir, para la auditoría. */
    sessionToken?: string
}

/**
 * Pasa cada acción por el mismo camino, así ningún tool puede saltarse la aprobación, olvidar el
 * resultado en el panel o dejar de auditar: nada con efecto se ejecuta sin aprobación humana.
 */
export class GatedAction {
    readonly #approvals: ApprovalBus
    readonly #humanApproval: HumanApproval
    readonly #audit: AuditLog

    constructor(approvals: ApprovalBus, humanApproval: HumanApproval, audit: AuditLog) {
        this.#approvals = approvals
        this.#humanApproval = humanApproval
        this.#audit = audit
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
        const audit = (approved: boolean, result: string, sessionToken = session?.token) => {
            this.#audit.record({
                actionType: request.tool,
                detail: request.auditDetail ?? request.detail,
                sessionToken,
                riskLevel: request.risk,
                approved,
                result,
            })
        }

        const { approval } = request
        const action = approval ? this.#approvals.create(input) : this.#approvals.createApproved(input)
        if (approval) {
            const decision = await this.#humanApproval.waitFor(action, session, extra, approval.waiting)
            if (decision !== 'approved') {
                const reasonNote = action.denyReasonNote
                audit(false, decision + reasonNote)
                return ToolResult.error(decision === 'denied' ? `${approval.denied}${reasonNote}` : approval.expired)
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
            audit(true, result.audit ?? result.text, result.sessionToken ?? session?.token)
            return ToolResult.text(result.text)
        } catch (err) {
            const message = ErrorMessage.of(err)
            action.attachOutcome({ error: message })
            audit(true, `error: ${message}`)
            return ToolResult.error(`${request.failed}: ${message}`)
        }
    }

    /** Registra en el panel y en la auditoría un comando bloqueado por política, que nunca se ejecuta. */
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
        this.#audit.record({
            actionType: request.tool,
            detail: request.detail,
            sessionToken: request.session?.token,
            riskLevel: 'blocked',
            approved: false,
            result: 'bloqueado por política',
        })
    }
}
