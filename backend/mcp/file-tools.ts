/**
 * @file Tools de archivos remotos: leer, proponer una edición y aplicarla.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { DiffEngine } from '../diff-engine.ts'
import { RiskClassifier } from '../risk-classifier.ts'
import { ToolGroup } from './tool-group.ts'
import { ToolResult } from './tool-result.ts'

/** Lee archivos y edita con un diff que la persona revisa antes de aplicarlo. */
export class FileTools extends ToolGroup {
    register(server: McpServer): void {
        server.registerTool(
            'read_file',
            {
                title: 'Leer archivo remoto',
                description: 'Lee un archivo de texto del servidor remoto. No espera aprobación, pero el operador ve qué archivo lees. Lee solo lo que necesite la tarea y pide permiso a quien te la ha dado antes de abrir archivos con secretos (.env, claves privadas).',
                inputSchema: {
                    token: z.string(),
                    path: z.string(),
                },
            },
            async ({ token, path }, extra) => {
                const session = this.requireSession(token)
                const connection = ToolGroup.requireConnection(session)
                return this.deps.gate.run(
                    {
                        tool: 'read_file',
                        type: 'read_file',
                        session,
                        detail: path,
                        risk: 'low',
                        failed: 'No se pudo leer el archivo',
                    },
                    extra,
                    async () => {
                        return { text: await connection.readFile(path) }
                    },
                )
            },
        )

        server.registerTool(
            'propose_file_edit',
            {
                title: 'Proponer edición de archivo',
                description:
                    'Prepara la edición de un archivo que ya existe y devuelve su diff y un edit_id, sin escribir nada. Revisa el diff y, si es lo que querías, aplícalo con apply_file_edit.',
                inputSchema: {
                    token: z.string(),
                    path: z.string(),
                    new_content: z.string().describe('Contenido completo del archivo tras la edición, no solo lo que cambia'),
                },
            },
            async ({ token, path, new_content }, extra) => {
                const session = this.requireSession(token)
                const connection = ToolGroup.requireConnection(session)
                return this.deps.gate.run(
                    {
                        tool: 'propose_file_edit',
                        type: 'propose_file_edit',
                        session,
                        detail: path,
                        risk: 'low',
                        failed: 'No se pudo generar el diff',
                    },
                    extra,
                    async () => {
                        const staged = this.deps.diffs.propose({ sessionId: session.id, host: session.host }, path, await connection.readFile(path), new_content)
                        return {
                            text: JSON.stringify({ edit_id: staged.id, diff: staged.diff }),
                            outcome: { output: `diff generado (edit_id: ${staged.id})` },
                        }
                    },
                )
            },
        )

        server.registerTool(
            'apply_file_edit',
            {
                title: 'Aplicar edición de archivo',
                description: 'Escribe en el servidor una edición preparada con propose_file_edit. Un operador humano revisa el diff completo antes. Si la deniega con un motivo, prepara otra edición siguiendo lo que dice.',
                inputSchema: {
                    token: z.string(),
                    edit_id: z.string(),
                },
            },
            async ({ token, edit_id }, extra) => {
                const { diffs, gate } = this.deps
                const session = this.requireSession(token)
                ToolGroup.requireConnection(session)

                // Solo una edición propuesta en esta sesión y contra este mismo servidor.
                const staged = diffs.get(edit_id, { sessionId: session.id, host: session.host })
                if (!staged) {
                    return ToolResult.error(`No existe ningún edit_id pendiente con ese id en esta sesión y servidor: ${edit_id}`)
                }

                return gate.run(
                    {
                        tool: 'apply_file_edit',
                        type: 'apply_file_edit',
                        session,
                        detail: staged.path,
                        diff: staged.diff,
                        risk: RiskClassifier.classifyFileEdit(staged.path),
                        approval: {
                            waiting: `edición de archivo (${staged.path})`,
                            denied: `El operador denegó la edición de: ${staged.path}.`,
                            expired: `Nadie respondió a tiempo la aprobación de: ${staged.path}`,
                        },
                        failed: 'No se pudo escribir el archivo',
                    },
                    extra,
                    async () => {
                        const connection = ToolGroup.currentConnection(session)
                        // Si el archivo cambió desde la propuesta, el diff aprobado ya no es lo que se escribiría.
                        if (DiffEngine.hash(await connection.readFile(staged.path)) !== staged.originalHash) {
                            throw new Error('El archivo ha cambiado desde que se propuso la edición; no se escribe nada. Vuelve a llamar a propose_file_edit.')
                        }
                        await connection.writeFile(staged.path, staged.newContent)
                        diffs.clear(edit_id)
                        return {
                            text: `Archivo actualizado: ${staged.path}`,
                            outcome: { output: `archivo actualizado: ${staged.path}` },
                        }
                    },
                )
            },
        )
    }
}
