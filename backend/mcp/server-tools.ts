/**
 * @file Tools de la conexión con el servidor remoto: conectar y desconectar.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { HostCache } from '../host-cache.ts'
import { ErrorMessage } from '../lib/error-message.ts'
import type { SshClient } from '../ssh/ssh-client.ts'
import { ToolGroup } from './tool-group.ts'

/** Conecta la sesión a un servidor elegido por la IA y la desconecta. */
export class ServerTools extends ToolGroup {
    register(server: McpServer): void {
        server.registerTool(
            'connect_server',
            {
                title: 'Conectar al servidor',
                description:
                    'Pide conectar la sesión a un servidor remoto (host, puerto, usuario): este gateway no tiene un servidor preconfigurado, lo eliges tú aquí. Requiere aprobación humana explícita ANTES de intentar nada: el operador ve a qué servidor quieres ir y decide si te deja intentarlo, antes de que se pruebe ninguna clave o se pida ninguna contraseña. Si se aprueba y no hay ninguna clave guardada todavía (o la que había ya no sirve), se le pide al operador una contraseña por el panel (nunca a la IA). Hay que llamar a esto y que termine bien antes de poder usar run_command, read_file, propose_file_edit o apply_file_edit.',
                inputSchema: {
                    token: z.string(),
                    host: z.string().describe('Nombre o IP del servidor remoto'),
                    port: z.number().int().min(1).max(65535).default(22).describe('Puerto SSH (por defecto 22)'),
                    username: z.string().describe('Usuario del sistema con el que conectarse por SSH'),
                },
            },
            async ({ token, host, port, username }, extra) => {
                const { approvals, humanApproval, sessions, sshClients, hostCache, audit } = this.deps
                const session = this.requireSession(token)

                const existing = sshClients.get(session.id)
                if (existing?.connected) {
                    return ToolGroup.text(`Ya había una conexión abierta con ${existing.hostName}.`)
                }
                if (existing?.connecting) {
                    return ToolGroup.error(`Ya hay una conexión en curso con ${existing.hostName} (esperando a que termine de conectar).`)
                }

                const profile = hostCache.getOrCreate(host, port, username)
                const label = HostCache.label(profile)
                const auditDetail = `connect_server ${label}`

                // Aprobación antes de tocar nada: ni probar la clave guardada ni pedir contraseña.
                const item = approvals.create({
                    type: 'connect_server',
                    sessionId: session.id,
                    tool: 'connect_server',
                    host: label,
                    detail: `La IA quiere conectarse a ${label}.${
                        profile.privateKeyPath
                            ? ' Hay una clave guardada de un intento anterior: se prueba primero, sin pedir nada.'
                            : ' Todavía no hay ninguna clave guardada para este servidor: si se aprueba, se te pedirá la contraseña.'
                    }`,
                    risk: 'medium',
                })
                const decision = await humanApproval.waitFor(item.id, extra, `conectar a ${label}`)
                if (decision !== 'approved') {
                    const reasonNote = approvals.denyReasonNote(item.id)
                    audit.record({ actionType: 'run_command', detail: auditDetail, sessionToken: token, approved: false, result: decision + reasonNote })
                    return ToolGroup.error(
                        decision === 'denied'
                            ? `El operador denegó la conexión a ${label}.${reasonNote}`
                            : `Nadie respondió a tiempo la petición de conectar a ${label}.`,
                    )
                }

                try {
                    const client = sshClients.getOrCreate(session.id, profile)
                    await humanApproval.keepAliveWhile(client.connect(), extra, `conectando a ${label}...`, session.id)
                    sessions.setHost(session.id, label)
                    const message = ServerTools.#describeConnection(client, label)
                    approvals.attachOutcome(item.id, { output: message })
                    audit.record({ actionType: 'run_command', detail: auditDetail, sessionToken: token, approved: true, result: message })
                    return ToolGroup.text(message)
                } catch (err) {
                    const message = ErrorMessage.of(err)
                    approvals.attachOutcome(item.id, { error: message })
                    audit.record({ actionType: 'run_command', detail: auditDetail, sessionToken: token, approved: true, result: `error: ${message}` })
                    return ToolGroup.error(`No se pudo conectar: ${message}`)
                }
            },
        )

        server.registerTool(
            'disconnect_server',
            {
                title: 'Desconectar del servidor',
                description:
                    'Cierra la conexión SSH de esta sesión (la terminal en vivo, el shell) sin cerrar la sesión en sí. Después hay que llamar a connect_server de nuevo antes de poder ejecutar comandos u otras tools que necesiten el servidor.',
                inputSchema: {
                    token: z.string(),
                },
            },
            async ({ token }) => {
                const session = this.requireSession(token)
                const client = this.deps.sshClients.get(session.id)
                if (!client?.connected) {
                    return ToolGroup.text('No había ninguna conexión abierta con el servidor.')
                }

                const item = this.deps.approvals.createApproved({
                    type: 'disconnect_server',
                    sessionId: session.id,
                    tool: 'disconnect_server',
                    host: session.host,
                    detail: 'La IA pidió cerrar la conexión SSH de esta sesión.',
                    risk: 'low',
                })
                client.disconnect()
                this.deps.approvals.attachOutcome(item.id, { output: 'Conexión cerrada. La sesión sigue abierta.' })
                this.deps.audit.record({ actionType: 'run_command', detail: 'disconnect_server', sessionToken: token, approved: true, result: 'servidor desconectado por la IA' })
                return ToolGroup.text('Conexión con el servidor cerrada. La sesión sigue abierta.')
            },
        )
    }

    /**
     * Cuenta a la IA cómo se autenticó de verdad y si se instaló una clave nueva, para que sepa si
     * la próxima vez hará falta contraseña.
     */
    static #describeConnection(client: SshClient, label: string): string {
        if (client.authMethod === 'key') {
            return `Conectado a ${label} usando la clave SSH ya guardada en la caché: no hizo falta pedir nada.`
        }
        const reason = client.keyFoundButRejected
            ? 'había una clave guardada de un intento anterior pero el servidor la rechazó.'
            : 'todavía no había ninguna clave guardada para este servidor.'
        const newKey = client.keyJustInstalled
            ? ' El operador generó e instaló una clave nueva durante esta conexión: la próxima vez ya no hará falta contraseña.'
            : ''
        return `Conectado a ${label} por contraseña: ${reason}${newKey}`
    }
}
