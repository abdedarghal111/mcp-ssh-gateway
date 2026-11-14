/**
 * @file Tool para ejecutar comandos en el servidor remoto.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { Session } from '../session-manager.ts'
import { ErrorMessage } from '../lib/error-message.ts'
import { RiskClassifier, type RiskLevel } from '../risk-classifier.ts'
import type { ToolExtra } from './human-approval.ts'
import { ToolGroup } from './tool-group.ts'

/** Ejecuta comandos en la terminal de la sesión, siempre con aprobación humana. */
export class CommandTools extends ToolGroup {
    register(server: McpServer): void {
        server.registerTool(
            'run_command',
            {
                title: 'Ejecutar comando',
                description:
                    "Ejecuta un comando shell en el servidor remoto por SSH, dentro de la terminal de esta sesión. Los comandos bloqueados nunca se ejecutan. Todo lo demás requiere aprobación humana explícita, sin excepción: el operador puede aprobar una vez o 'siempre' (para esta sesión) desde el panel.",
                inputSchema: {
                    token: z.string(),
                    command: z.string(),
                },
            },
            async ({ token, command }, extra) => {
                const { approvals, audit } = this.deps
                const session = this.requireSession(token)
                this.requireConnectedClient(session)
                const risk = RiskClassifier.classifyCommand(command)

                if (risk === 'blocked') {
                    const blocked = approvals.createApproved({ type: 'run_command', sessionId: session.id, tool: 'run_command', host: session.host, detail: command, risk })
                    // Con su resultado final, el panel no lo muestra como «ejecutando».
                    approvals.attachOutcome(blocked.id, { error: 'Bloqueado por política de seguridad: no se ha ejecutado.' })
                    audit.record({ actionType: 'run_command', detail: command, sessionToken: token, riskLevel: risk, approved: false, result: 'bloqueado por política' })
                    return ToolGroup.error(`Comando bloqueado por política de seguridad, no se ejecuta bajo ninguna circunstancia: ${command}`)
                }

                const approval = await this.#approve(session, command, risk, extra)
                if ('decision' in approval) {
                    const reasonNote = approvals.denyReasonNote(approval.itemId)
                    audit.record({ actionType: 'run_command', detail: command, sessionToken: token, riskLevel: risk, approved: false, result: approval.decision + reasonNote })
                    return ToolGroup.error(
                        approval.decision === 'denied'
                            ? `El operador denegó el comando: ${command}.${reasonNote}`
                            : `Nadie respondió a tiempo la aprobación del comando: ${command}`,
                    )
                }

                try {
                    const run = this.currentClient(session).runCommand(command, approval.itemId)
                    const result = await this.deps.humanApproval.keepAliveWhile(run, extra, `ejecutando: ${command}`, session.id)
                    approvals.attachOutcome(approval.itemId, { output: result.output, exitCode: result.exitCode })
                    audit.record({ actionType: 'run_command', detail: command, sessionToken: token, riskLevel: risk, approved: true, result: `exit ${result.exitCode}` })
                    return ToolGroup.text(result.output)
                } catch (err) {
                    const message = ErrorMessage.of(err)
                    approvals.attachOutcome(approval.itemId, { error: message })
                    audit.record({ actionType: 'run_command', detail: command, sessionToken: token, riskLevel: risk, approved: true, result: `error: ${message}` })
                    return ToolGroup.error(`Error ejecutando el comando: ${message}`)
                }
            },
        )
    }

    /**
     * Consigue la aprobación del comando. Ninguno se ejecuta sin ella, ni siquiera los de solo
     * lectura; la única excepción es un comando idéntico aprobado «siempre» en esta sesión, que se
     * aprueba solo pero sigue apareciendo en el panel.
     * @returns La fila del panel si se aprueba, o la decisión si no.
     */
    async #approve(
        session: Session,
        command: string,
        risk: RiskLevel,
        extra: ToolExtra,
    ): Promise<{ itemId: string } | { itemId: string; decision: 'denied' | 'expired' }> {
        const { approvals, humanApproval, sessions } = this.deps
        const input = { type: 'run_command' as const, sessionId: session.id, tool: 'run_command', host: session.host, detail: command, risk }

        if (sessions.isAlwaysApproved(session.id, command)) {
            return { itemId: approvals.createApproved(input).id }
        }

        const item = approvals.create(input)
        const decision = await humanApproval.waitFor(item.id, extra, `comando (${command})`)
        if (decision !== 'approved') {
            return { itemId: item.id, decision }
        }
        return { itemId: item.id }
    }
}
