/**
 * @file Tools de archivos remotos: leer, proponer una edición y aplicarla.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { DiffEngine } from '../diff-engine.ts'
import { ErrorMessage } from '../lib/error-message.ts'
import { RiskClassifier } from '../risk-classifier.ts'
import { ToolGroup } from './tool-group.ts'

/** Lee archivos y edita con un diff que la persona revisa antes de aplicarlo. */
export class FileTools extends ToolGroup {
    register(server: McpServer): void {
        server.registerTool(
            'read_file',
            {
                title: 'Leer archivo remoto',
                description: 'Lee un archivo del servidor remoto. Solo lectura, auto-aprobado.',
                inputSchema: {
                    token: z.string(),
                    path: z.string(),
                },
            },
            async ({ token, path }) => {
                const { approvals, audit } = this.deps
                const session = this.requireSession(token)
                const client = this.requireConnectedClient(session)
                const item = approvals.createApproved({ type: 'read_file', sessionId: session.id, tool: 'read_file', host: session.host, detail: path, risk: 'low' })

                try {
                    const content = await client.readFile(path)
                    approvals.attachOutcome(item.id, { output: content })
                    audit.record({ actionType: 'read_file', detail: path, sessionToken: token, approved: true, result: 'ok' })
                    return ToolGroup.text(content)
                } catch (err) {
                    const message = ErrorMessage.of(err)
                    approvals.attachOutcome(item.id, { error: message })
                    audit.record({ actionType: 'read_file', detail: path, sessionToken: token, approved: true, result: `error: ${message}` })
                    return ToolGroup.error(`No se pudo leer el archivo: ${message}`)
                }
            },
        )

        server.registerTool(
            'propose_file_edit',
            {
                title: 'Proponer edición de archivo',
                description:
                    'Genera un diff entre el contenido actual del archivo remoto y el nuevo contenido propuesto. No escribe nada todavía.',
                inputSchema: {
                    token: z.string(),
                    path: z.string(),
                    new_content: z.string(),
                },
            },
            async ({ token, path, new_content }) => {
                const { approvals, diffs, audit } = this.deps
                const session = this.requireSession(token)
                const client = this.requireConnectedClient(session)
                const item = approvals.createApproved({ type: 'propose_file_edit', sessionId: session.id, tool: 'propose_file_edit', host: session.host, detail: path, risk: 'low' })

                try {
                    const staged = diffs.propose({ sessionId: session.id, host: session.host }, path, await client.readFile(path), new_content)
                    approvals.attachOutcome(item.id, { output: `diff generado (edit_id: ${staged.id})` })
                    audit.record({ actionType: 'propose_file_edit', detail: path, sessionToken: token, result: 'diff generado' })
                    return ToolGroup.text(JSON.stringify({ edit_id: staged.id, diff: staged.diff }))
                } catch (err) {
                    const message = ErrorMessage.of(err)
                    approvals.attachOutcome(item.id, { error: message })
                    audit.record({ actionType: 'propose_file_edit', detail: path, sessionToken: token, result: `error: ${message}` })
                    return ToolGroup.error(`No se pudo generar el diff: ${message}`)
                }
            },
        )

        server.registerTool(
            'apply_file_edit',
            {
                title: 'Aplicar edición de archivo',
                description: 'Aplica un diff generado previamente con propose_file_edit. Requiere aprobación humana mostrando el diff completo.',
                inputSchema: {
                    token: z.string(),
                    edit_id: z.string(),
                },
            },
            async ({ token, edit_id }, extra) => {
                const { approvals, humanApproval, diffs, audit } = this.deps
                const session = this.requireSession(token)
                this.requireConnectedClient(session)

                // Solo una edición propuesta en esta sesión y contra este mismo servidor.
                const staged = diffs.get(edit_id, { sessionId: session.id, host: session.host })
                if (!staged) {
                    return ToolGroup.error(`No existe ningún edit_id pendiente con ese id en esta sesión y servidor: ${edit_id}`)
                }

                const risk = RiskClassifier.classifyFileEdit(staged.path)
                const item = approvals.create({
                    type: 'apply_file_edit',
                    sessionId: session.id,
                    tool: 'apply_file_edit',
                    host: session.host,
                    detail: staged.path,
                    diff: staged.diff,
                    risk,
                })
                const decision = await humanApproval.waitFor(item.id, extra, `edición de archivo (${staged.path})`)
                if (decision !== 'approved') {
                    const reasonNote = approvals.denyReasonNote(item.id)
                    audit.record({ actionType: 'apply_file_edit', detail: staged.path, sessionToken: token, riskLevel: risk, approved: false, result: decision + reasonNote })
                    return ToolGroup.error(
                        decision === 'denied'
                            ? `El operador denegó la edición de: ${staged.path}.${reasonNote}`
                            : `Nadie respondió a tiempo la aprobación de: ${staged.path}`,
                    )
                }

                try {
                    const client = this.currentClient(session)
                    // Si el archivo cambió desde la propuesta, el diff aprobado ya no es lo que se escribiría.
                    if (DiffEngine.hash(await client.readFile(staged.path)) !== staged.originalHash) {
                        throw new Error('El archivo ha cambiado desde que se propuso la edición; no se escribe nada. Vuelve a llamar a propose_file_edit.')
                    }
                    await client.writeFile(staged.path, staged.newContent)
                    diffs.clear(edit_id)
                    approvals.attachOutcome(item.id, { output: `archivo actualizado: ${staged.path}` })
                    audit.record({ actionType: 'apply_file_edit', detail: staged.path, sessionToken: token, riskLevel: risk, approved: true, result: 'ok' })
                    return ToolGroup.text(`Archivo actualizado: ${staged.path}`)
                } catch (err) {
                    const message = ErrorMessage.of(err)
                    approvals.attachOutcome(item.id, { error: message })
                    audit.record({ actionType: 'apply_file_edit', detail: staged.path, sessionToken: token, riskLevel: risk, approved: true, result: `error: ${message}` })
                    return ToolGroup.error(`No se pudo escribir el archivo: ${message}`)
                }
            },
        )
    }
}
