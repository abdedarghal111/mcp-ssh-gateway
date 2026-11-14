/**
 * @file Rutas REST con las que el panel resuelve los pendientes: aprobar, denegar y cancelar.
 */

import { Router, type Response } from 'express'
import type { ApprovalBus } from '../approval-bus.ts'
import type { SessionManager } from '../session-manager.ts'
import type { SshClientRegistry } from '../ssh/ssh-client-registry.ts'

/** Rutas de `/api/pending`. */
export class ApprovalRoutes {
    readonly #approvals: ApprovalBus
    readonly #sessions: SessionManager
    readonly #sshClients: SshClientRegistry

    constructor(approvals: ApprovalBus, sessions: SessionManager, sshClients: SshClientRegistry) {
        this.#approvals = approvals
        this.#sessions = sessions
        this.#sshClients = sshClients
    }

    router(): Router {
        const router = Router()

        router.get('/api/pending', (_req, res) => {
            res.json({ pending: this.#approvals.list() })
        })

        router.post('/api/pending/:id/approve', (req, res) => {
            this.#respond(res, this.#approvals.resolve(req.params.id, 'approved'))
        })

        // El motivo es opcional y va a la IA junto con la denegación.
        router.post('/api/pending/:id/deny', (req, res) => {
            const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined
            this.#respond(res, this.#approvals.resolve(req.params.id, 'denied', reason))
        })

        // Además de aprobar esta vez, recuerda el comando exacto para la sesión mientras siga abierta.
        // Solo tiene sentido en run_command: el resto de tipos no son comandos repetibles.
        router.post('/api/pending/:id/approve-always', (req, res) => {
            const item = this.#approvals.resolve(req.params.id, 'approved')
            if (item?.type === 'run_command' && item.sessionId) {
                this.#sessions.markAlwaysApproved(item.sessionId, item.detail)
            }
            this.#respond(res, item)
        })

        // Sustituye al tiempo límite que no existe: corta lo que se está ejecutando ahora (un comando o
        // la instalación de una clave) y la IA recibe al momento un error claro. Solo cancela si lo que
        // se ejecuta es este pendiente, aunque se pulse en otra fila.
        router.post('/api/pending/:id/cancel', (req, res) => {
            const item = this.#approvals.get(req.params.id)
            if (!item) {
                res.status(404).json({ error: 'No encontrado' })
                return
            }
            if (!item.sessionId) {
                res.status(400).json({ error: 'Este pendiente no tiene una sesión asociada, no hay nada que cancelar' })
                return
            }
            const cancelled = this.#sshClients.get(item.sessionId)?.cancelCurrentCommand(item.id) ?? false
            if (!cancelled) {
                res.status(409).json({ error: 'Este elemento no está en ejecución ahora mismo (ya terminó, está en cola o no se puede cancelar)' })
                return
            }
            res.json({ ok: true })
        })

        return router
    }

    /** Responde con el pendiente resuelto, o con 404 si no existía o ya estaba resuelto. */
    #respond(res: Response, item: unknown): void {
        if (!item) {
            res.status(404).json({ error: 'No encontrado o ya resuelto' })
            return
        }
        res.json({ item })
    }
}
