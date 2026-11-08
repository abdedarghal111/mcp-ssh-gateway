/**
 * @file Rutas REST de las sesiones: listarlas y cerrarlas desde el panel.
 */

import { Router } from 'express'
import { SessionManager } from '../session-manager.ts'
import type { SshClientRegistry } from '../ssh/ssh-client-registry.ts'

/** Rutas de `/api/sessions`. */
export class SessionRoutes {
    readonly #sessions: SessionManager
    readonly #sshClients: SshClientRegistry

    constructor(sessions: SessionManager, sshClients: SshClientRegistry) {
        this.#sessions = sessions
        this.#sshClients = sshClients
    }

    router(): Router {
        const router = Router()

        router.get('/api/sessions', (_req, res) => {
            res.json({ sessions: this.#sessions.list().map(SessionManager.toPublic) })
        })

        // La persona puede cerrar una sesión desde el panel, igual que la IA con close_session.
        router.post('/api/sessions/:id/close', (req, res) => {
            this.#sshClients.get(req.params.id)?.disconnect()
            const session = this.#sessions.close(req.params.id, 'closed_by_operator')
            if (!session) {
                res.status(404).json({ error: 'Sesión no encontrada o ya cerrada' })
                return
            }
            res.json({ session: SessionManager.toPublic(session) })
        })

        return router
    }
}
