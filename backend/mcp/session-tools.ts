/**
 * @file Tools de la sesión: pedir acceso, entrar en una abierta, listar pendientes y cerrar la sesión.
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
            'list_sessions',
            {
                title: 'Listar sesiones abiertas',
                description:
                    'Lista las sesiones abiertas en el gateway, también las que ha abierto y conectado el operador desde el panel, con su id, su motivo y su servidor. Para trabajar en una, pide entrar con join_session. Solo lectura, no necesita token.',
            },
            async () => {
                // Sin el token: ver una sesión no da acceso a ella.
                const open = this.deps.sessions.list().filter((session) => session.isActive).map((session) => ({
                    session_id: session.id,
                    reason: session.reason,
                    server: session.host,
                    connected: session.connection?.connected ?? false,
                }))
                return ToolResult.text(JSON.stringify(open))
            },
        )

        server.registerTool(
            'join_session',
            {
                title: 'Entrar en una sesión abierta',
                description:
                    'Pide trabajar en una sesión que ya está abierta, en lugar de abrir otra con request_access. Úsalo cuando el usuario te dé el id de una sesión o te pida usar una de list_sessions. Si el operador lo aprueba, devuelve su session_token; si ya está conectada, no hace falta connect_server.',
                inputSchema: {
                    session_id: z.string().describe('Id de la sesión: el que te ha dado el usuario o el de list_sessions'),
                    reason: z.string().describe('Qué vas a hacer en ella y para qué, en concreto'),
                },
            },
            async ({ session_id, reason }, extra) => {
                const session = this.deps.sessions.get(session_id)
                if (!session?.isActive) {
                    return ToolResult.error('No hay ninguna sesión abierta con ese id. Llama a list_sessions para ver las que hay.')
                }
                return this.deps.gate.run(
                    {
                        tool: 'join_session',
                        type: 'join_session',
                        session,
                        detail: reason,
                        risk: 'medium',
                        approval: {
                            waiting: `entrar en una sesión abierta (${reason})`,
                            denied: 'El operador humano denegó entrar en la sesión.',
                            expired: 'Nadie respondió a tiempo la petición de entrar en la sesión.',
                        },
                        failed: 'No se pudo entrar en la sesión',
                    },
                    extra,
                    async () => ({
                        text: JSON.stringify({
                            session_token: session.token,
                            server: session.host,
                            connected: session.connection?.connected ?? false,
                            expires_in: Math.max(0, Math.round((session.expiresAt - Date.now()) / 1000)),
                            max_calls: session.callsRemaining,
                        }),
                        // El token solo lo recibe la IA: nunca va al panel.
                        outcome: null,
                    }),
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
                    'Cierra el servidor (si había una conexión SSH abierta) y termina la sesión. Después de esto hay que pedir acceso de nuevo con request_access. Si la sesión es del operador, solo se cierra si él lo aprueba: al terminar, dile que has acabado en lugar de cerrarla.',
                inputSchema: {
                    token: z.string(),
                },
            },
            async ({ token }, extra) => {
                const session = this.requireSession(token)
                return this.deps.gate.run(
                    {
                        tool: 'close_session',
                        type: 'close_session',
                        session,
                        detail: 'La IA pidió cerrar esta sesión y su conexión SSH.',
                        risk: 'low',
                        // Lo que abrió la IA lo cierra sin preguntar; lo de la persona, solo si lo aprueba.
                        approval: session.ownedByOperator
                            ? {
                                waiting: 'cerrar la sesión que abrió el operador',
                                denied: 'El operador quiere mantener su sesión abierta.',
                                expired: 'Nadie respondió a tiempo: la sesión del operador sigue abierta.',
                            }
                            : undefined,
                        failed: 'No se pudo cerrar la sesión',
                    },
                    extra,
                    async () => {
                        const hadServer = session.connection?.connected ?? false
                        session.close('closed_by_tool')
                        return { text: hadServer ? 'Servidor y sesión cerrados.' : 'Sesión cerrada (no había servidor conectado).' }
                    },
                )
            },
        )
    }
}
