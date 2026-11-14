/**
 * @file Rutas REST de las sesiones: listarlas y cerrarlas desde el panel.
 */

import { Router } from 'express'
import type { SessionManager } from '../session-manager.ts'

/** Rutas de `/api/sessions`. Las sesiones salen sin su token: su `toJSON` lo quita. */
export class SessionRoutes {
    readonly #sessions: SessionManager

    constructor(sessions: SessionManager) {
        this.#sessions = sessions
    }

    router(): Router {
        const router = Router()

        router.get('/api/sessions', (_req, res) => {
            res.json({ sessions: this.#sessions.list() })
        })

        // La persona puede cerrar una sesión desde el panel, igual que la IA con close_session.
        router.post('/api/sessions/:id/close', (req, res) => {
            const session = this.#sessions.get(req.params.id)
            if (!session?.close('closed_by_operator')) {
                res.status(404).json({ error: 'Sesión no encontrada o ya cerrada' })
                return
            }
            res.json({ session })
        })

        return router
    }
}
