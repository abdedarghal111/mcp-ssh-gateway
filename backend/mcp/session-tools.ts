/**
 * @file Tools de la sesión: pedir acceso, listar pendientes y cerrar la sesión.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { ToolGroup } from './tool-group.ts'
import { ToolResult } from './tool-result.ts'

/** Abre, consulta y cierra las sesiones de acceso. */
export class SessionTools extends ToolGroup {
    register(server: McpServer): void {
        server.registerTool(
            'request_access',
            {
                title: 'Solicitar acceso',
                description:
                    'Abre una sesión de trabajo: es el primer paso. Un operador humano lee el motivo y decide. Si la aprueba, devuelve un session_token, que hay que pasar como token al resto de los tools. Cada sesión tiene su propia conexión al servidor.',
                inputSchema: {
                    reason: z.string().describe('Qué vas a hacer y para qué, en concreto: «revisar por qué nginx devuelve 502», no «tareas varias»'),
                },
            },
            async ({ reason }, extra) => {
                const { gate, sessions, config } = this.deps
                // Aún no hay servidor elegido: lo decide la IA en connect_server, con su propia aprobación.
                return gate.run(
                    {
                        tool: 'request_access',
                        type: 'session_request',
                        detail: reason,
                        risk: 'low',
                        approval: {
                            waiting: `acceso a sesión (${reason})`,
                            denied: 'El operador humano denegó el acceso a la sesión.',
                            expired: 'Nadie respondió la solicitud de acceso a tiempo (expiró).',
                        },
                        failed: 'No se pudo abrir la sesión',
                    },
                    extra,
                    async () => {
                        const session = sessions.create(reason)
                        return {
                            text: JSON.stringify({
                                session_token: session.token,
                                expires_in: Math.round(config.sessionTimeoutMs / 1000),
                                max_calls: config.sessionMaxCalls,
                            }),
                            // El token solo lo recibe la IA: nunca va al panel.
                            outcome: null,
                        }
                    },
                )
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
                const pending = this.deps.approvals.list().filter((action) => action.sessionId === session.id && action.isPending)
                return ToolResult.text(JSON.stringify(pending))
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
                const hadServer = session.connection?.connected ?? false
                session.close('closed_by_tool')
                return ToolResult.text(hadServer ? 'Servidor y sesión cerrados.' : 'Sesión cerrada (no había servidor conectado).')
            },
        )
    }
}
