/**
 * @file Tool para ejecutar comandos en el servidor remoto.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { RiskClassifier } from '../risk-classifier.ts'
import { ToolGroup } from './tool-group.ts'
import { ToolResult } from './tool-result.ts'

/** Ejecuta comandos en la terminal de la sesión, siempre con aprobación humana. */
export class CommandTools extends ToolGroup {
    register(server: McpServer): void {
        server.registerTool(
            'run_command',
            {
                title: 'Ejecutar comando',
                description:
                    'Ejecuta un comando en el servidor remoto y devuelve su salida. Un operador humano lo lee antes de que se envíe y decide si se ejecuta, así que tiene que entenderse a la primera: un solo propósito, escrito tal cual es, sin codificarlo ni ofuscarlo. No ocultes la salida ni los errores (> /dev/null, 2>/dev/null, || true, modos silenciosos); si va a ser muy larga, pide menos líneas. Si se deniega con un motivo, reescribe el comando siguiendo lo que dice y vuelve a enviarlo. Los comandos destructivos bloqueados no se ejecutan nunca. Para editar archivos, usa propose_file_edit.',
                inputSchema: {
                    token: z.string(),
                    command: z.string().describe('Comando completo y legible, no interactivo y sin contraseñas ni claves'),
                },
            },
            async ({ token, command }, extra) => {
                const session = this.requireSession(token)
                ToolGroup.requireConnection(session)
                const risk = RiskClassifier.classifyCommand(command)

                if (risk === 'blocked') {
                    this.deps.gate.block({ tool: 'run_command', type: 'run_command', session, detail: command })
                    return ToolResult.error(`Comando bloqueado por política de seguridad, no se ejecuta bajo ninguna circunstancia: ${command}`)
                }

                // Ninguno se ejecuta sin aprobación, ni siquiera los de solo lectura; la única excepción
                // es un comando idéntico aprobado «siempre» en esta sesión, que sigue apareciendo en el panel.
                return this.deps.gate.run(
                    {
                        tool: 'run_command',
                        type: 'run_command',
                        session,
                        detail: command,
                        risk,
                        approval: session.isAlwaysApproved(command)
                            ? undefined
                            : {
                                waiting: `comando (${command})`,
                                denied: `El operador denegó el comando: ${command}.`,
                                expired: `Nadie respondió a tiempo la aprobación del comando: ${command}`,
                            },
                        progress: `ejecutando: ${command}`,
                        failed: 'Error ejecutando el comando',
                    },
                    extra,
                    async (action) => {
                        const result = await ToolGroup.currentConnection(session).runCommand(command, action.id)
                        return { text: result.output, outcome: { output: result.output, exitCode: result.exitCode } }
                    },
                )
            },
        )
    }
}
