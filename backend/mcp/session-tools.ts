/**
 * @file Tools de la sesión: pedir acceso, listar pendientes y cerrar la sesión.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { ToolGroup } from './tool-group.ts'

/** Abre, consulta y cierra las sesiones de acceso. */
export class SessionTools extends ToolGroup {
    register(server: McpServer): void {
        server.registerTool(
            'request_access',
            {
                title: 'Solicitar acceso',
                description:
                    'Abre una sesión nueva. Requiere aprobación humana explícita. Si se aprueba, devuelve un session_token que hay que pasar al resto de las tools; cada sesión tiene su propia conexión al servidor, independiente de otras sesiones.',
                inputSchema: {
                    reason: z.string().describe('Por qué necesitas acceso al servidor remoto'),
                },
            },
            async ({ reason }, extra) => {
                const { approvals, humanApproval, sessions, audit, config } = this.deps
                // Aún no hay servidor elegido: lo decide la IA en connect_server, con su propio pendiente.
                const item = approvals.create({ type: 'session_request', tool: 'request_access', detail: reason, risk: 'low' })
                const decision = await humanApproval.waitFor(item.id, extra, `acceso a sesión (${reason})`)

                if (decision !== 'approved') {
                    const reasonNote = approvals.denyReasonNote(item.id)
                    audit.record({ actionType: 'request_access', detail: reason, approved: false, result: decision + reasonNote })
                    return ToolGroup.error(
                        decision === 'denied'
                            ? `El operador humano denegó el acceso a la sesión.${reasonNote}`
                            : 'Nadie respondió la solicitud de acceso a tiempo (expiró).',
                    )
                }

                const session = sessions.create(reason)
                audit.record({ actionType: 'request_access', detail: reason, sessionToken: session.token, approved: true, result: 'ok' })
                return ToolGroup.text(JSON.stringify({
                    session_token: session.token,
                    expires_in: Math.round(config.sessionTimeoutMs / 1000),
                    max_calls: config.sessionMaxCalls,
                }))
            },
        )

        server.registerTool(
            'list_pending',
            {
                title: 'Listar pendientes',
                description: 'Lista las acciones de esta sesión que siguen en espera de aprobación humana. Solo lectura, auto-aprobado.',
                inputSchema: {
                    token: z.string(),
                },
            },
            async ({ token }) => {
                const session = this.requireSession(token)
                // Solo lo de esta sesión y aún sin decidir: el resto puede llevar salidas y archivos de otras sesiones.
                const pending = this.deps.approvals.list().filter((item) => item.sessionId === session.id && item.status === 'pending')
                return ToolGroup.text(JSON.stringify(pending))
            },
        )

        server.registerTool(
            'close_session',
            {
                title: 'Cerrar sesión',
                description:
                    'Cierra el servidor (si había una conexión SSH abierta) y termina la sesión. Después de esto hay que pedir acceso de nuevo con request_access.',
                inputSchema: {
                    token: z.string(),
                },
            },
            async ({ token }) => {
                const session = this.requireSession(token)
                const client = this.deps.sshClients.get(session.id)
                const hadServer = client?.connected ?? false
                client?.disconnect()
                this.deps.sessions.close(session.id, 'closed_by_tool')

                this.deps.audit.record({ actionType: 'request_access', detail: 'close_session', sessionToken: token, approved: true, result: 'sesión cerrada por la IA' })
                return ToolGroup.text(hadServer ? 'Servidor y sesión cerrados.' : 'Sesión cerrada (no había servidor conectado).')
            },
        )
    }
}
