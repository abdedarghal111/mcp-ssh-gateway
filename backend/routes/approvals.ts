/**
 * @file Rutas REST con las que el panel resuelve los pendientes: aprobar, denegar y cancelar.
 */

import { Router, type Response } from 'express'
import type { ApprovalBus } from '../approval-bus.ts'
import type { PendingAction } from '../pending-action.ts'
import type { SessionManager } from '../session-manager.ts'

/** Rutas de `/api/pending`. */
export class ApprovalRoutes {
    readonly #approvals: ApprovalBus
    readonly #sessions: SessionManager

    constructor(approvals: ApprovalBus, sessions: SessionManager) {
        this.#approvals = approvals
        this.#sessions = sessions
    }

    router(): Router {
        const router = Router()

        router.get('/api/pending', (_req, res) => {
            res.json({ pending: this.#approvals.list() })
        })

        router.post('/api/pending/:id/approve', (req, res) => {
            const action = this.#approvals.get(req.params.id)
            this.#respond(res, action?.approve() ? action : undefined)
        })

        // El motivo es opcional y va a la IA junto con la denegación.
        router.post('/api/pending/:id/deny', (req, res) => {
            const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined
            const action = this.#approvals.get(req.params.id)
            this.#respond(res, action?.deny(reason) ? action : undefined)
        })

        // Además de aprobar esta vez, recuerda el comando exacto para la sesión mientras siga abierta.
        // Solo tiene sentido en run_command: el resto de tipos no son comandos repetibles.
        router.post('/api/pending/:id/approve-always', (req, res) => {
            const action = this.#approvals.get(req.params.id)
            if (!action?.approve()) {
                this.#respond(res, undefined)
                return
            }
            if (action.type === 'run_command' && action.sessionId) {
                this.#sessions.get(action.sessionId)?.approveAlways(action.detail)
            }
            this.#respond(res, action)
        })

        // Sustituye al tiempo límite que no existe: corta lo que se está ejecutando ahora (un comando o
        // la instalación de una clave) y la IA recibe al momento un error claro. Solo cancela si lo que
        // se ejecuta es este pendiente, aunque se pulse en otra fila.
        router.post('/api/pending/:id/cancel', (req, res) => {
            const action = this.#approvals.get(req.params.id)
            if (!action) {
                res.status(404).json({ error: 'No encontrado' })
                return
            }
            if (!action.sessionId) {
                res.status(400).json({ error: 'Este pendiente no tiene una sesión asociada, no hay nada que cancelar' })
                return
            }
            const connection = this.#sessions.get(action.sessionId)?.connection
            const cancelled = connection?.cancelCurrentCommand(action.id) ?? false
            if (!cancelled) {
                res.status(409).json({ error: 'Este elemento no está en ejecución ahora mismo (ya terminó, está en cola o no se puede cancelar)' })
                return
            }
            res.json({ ok: true })
        })

        return router
    }

    /** Responde con la acción resuelta, o con 404 si no existía o ya estaba resuelta. */
    #respond(res: Response, action: PendingAction | undefined): void {
        if (!action) {
            res.status(404).json({ error: 'No encontrado o ya resuelto' })
            return
        }
        res.json({ item: action })
    }
}
