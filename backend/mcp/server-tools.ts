/**
 * @file Tools de la conexión con el servidor remoto: conectar y desconectar.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { ServerConnection } from '../ssh/server-connection.ts'
import { ToolGroup } from './tool-group.ts'
import { ToolResult } from './tool-result.ts'

/** Conecta la sesión a un servidor elegido por la IA y la desconecta. */
export class ServerTools extends ToolGroup {
    register(server: McpServer): void {
        server.registerTool(
            'connect_server',
            {
                title: 'Conectar al servidor',
                description:
                    'Conecta la sesión con un servidor remoto por SSH. Hace falta antes de run_command, read_file, propose_file_edit y apply_file_edit. Usa el host y el usuario que te hayan indicado; si no los sabes, pregúntalos. Un operador humano aprueba la conexión antes de que se intente y se encarga de las credenciales: no pidas ni envíes contraseñas.',
                inputSchema: {
                    token: z.string(),
                    host: z.string().describe('Nombre o IP del servidor remoto'),
                    port: z.number().int().min(1).max(65535).default(22).describe('Puerto SSH (por defecto 22)'),
                    username: z.string().describe('Usuario del sistema con el que conectarse por SSH'),
                },
            },
            async ({ token, host, port, username }, extra) => {
                const session = this.requireSession(token)
                const existing = session.connection
                if (existing?.connected) {
                    return ToolResult.text(`Ya había una conexión abierta con ${existing.hostName}.`)
                }
                if (existing?.connecting) {
                    return ToolResult.error(`Ya hay una conexión en curso con ${existing.hostName} (esperando a que termine de conectar).`)
                }

                const known = this.deps.hostCache.getOrCreate({ host, port, username })
                const label = known.label

                // Aprobación antes de tocar nada: ni probar la clave guardada ni pedir contraseña.
                return this.deps.gate.run(
                    {
                        tool: 'connect_server',
                        type: 'connect_server',
                        session,
                        host: label,
                        detail: `La IA quiere conectarse a ${label}.${
                            known.hasKey
                                ? ' Hay una clave guardada de un intento anterior: se prueba primero, sin pedir nada.'
                                : ' Todavía no hay ninguna clave guardada para este servidor: si se aprueba, se te pedirá la contraseña.'
                        }`,
                        risk: 'medium',
                        approval: {
                            waiting: `conectar a ${label}`,
                            denied: `El operador denegó la conexión a ${label}.`,
                            expired: `Nadie respondió a tiempo la petición de conectar a ${label}.`,
                        },
                        progress: `conectando a ${label}...`,
                        failed: 'No se pudo conectar',
                    },
                    extra,
                    async () => {
                        return { text: ServerTools.#describeConnection(await session.connect(known)) }
                    },
                )
            },
        )

        server.registerTool(
            'disconnect_server',
            {
                title: 'Desconectar del servidor',
                description:
                    'Cierra la conexión SSH de esta sesión (la terminal en vivo, el shell) sin cerrar la sesión en sí. Después hay que llamar a connect_server de nuevo antes de poder ejecutar comandos u otras tools que necesiten el servidor. Si la conexión la abrió el operador, solo se cierra si él lo aprueba.',
                inputSchema: {
                    token: z.string(),
                },
            },
            async ({ token }, extra) => {
                const session = this.requireSession(token)
                const connection = session.connection
                if (!connection?.connected) {
                    return ToolResult.text('No había ninguna conexión abierta con el servidor.')
                }

                // Lo que abrió la IA lo cierra sin preguntar, aunque queda en el panel; lo de la persona, solo si lo aprueba.
                return this.deps.gate.run(
                    {
                        tool: 'disconnect_server',
                        type: 'disconnect_server',
                        session,
                        detail: 'La IA pidió cerrar la conexión SSH de esta sesión.',
                        risk: 'low',
                        approval: session.ownedByOperator
                            ? {
                                waiting: 'cerrar la conexión que abrió el operador',
                                denied: 'El operador quiere mantener su conexión abierta.',
                                expired: 'Nadie respondió a tiempo: la conexión del operador sigue abierta.',
                            }
                            : undefined,
                        failed: 'No se pudo desconectar',
                    },
                    extra,
                    async () => {
                        connection.disconnect()
                        return {
                            text: 'Conexión con el servidor cerrada. La sesión sigue abierta.',
                            outcome: { output: 'Conexión cerrada. La sesión sigue abierta.' },
                        }
                    },
                )
            },
        )
    }

    /**
     * Cuenta a la IA cómo se autenticó de verdad y si se instaló una clave nueva, para que sepa si
     * la próxima vez hará falta contraseña.
     */
    static #describeConnection(connection: ServerConnection): string {
        const label = connection.hostName
        if (connection.authMethod === 'key') {
            return `Conectado a ${label} usando la clave SSH ya guardada: no hizo falta pedir nada.`
        }
        const reason = connection.keyFoundButRejected
            ? 'había una clave guardada de un intento anterior pero el servidor la rechazó.'
            : 'todavía no había ninguna clave guardada para este servidor.'
        const newKey = connection.keyJustInstalled
            ? ' El operador generó e instaló una clave nueva durante esta conexión: la próxima vez ya no hará falta contraseña.'
            : ''
        return `Conectado a ${label} por contraseña: ${reason}${newKey}`
    }
}
