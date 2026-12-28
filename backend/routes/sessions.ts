/**
 * @file Rutas REST de las sesiones: listarlas, abrirlas, conectarlas y cerrarlas desde el panel.
 */

import { Router } from 'express'
import type { OperatorConnector } from '../operator-connector.ts'
import type { SessionManager } from '../session-manager.ts'
import { KnownHost } from '../ssh/known-host.ts'

/** Rutas de `/api/sessions`. Las sesiones salen sin su token: su `toJSON` lo quita. */
export class SessionRoutes {
    readonly #sessions: SessionManager
    readonly #connector: OperatorConnector

    constructor(sessions: SessionManager, connector: OperatorConnector) {
        this.#sessions = sessions
        this.#connector = connector
    }

    router(): Router {
        const router = Router()

        router.get('/api/sessions', (_req, res) => {
            res.json({ sessions: this.#sessions.list() })
        })

        // La persona abre una sesión y la conecta. Se responde sin esperar a la conexión, que puede
        // necesitar la contraseña: el panel sigue lo que pasa por el WebSocket.
        router.post('/api/sessions', (req, res) => {
            const address = KnownHost.parse(String(req.body?.address ?? ''))
            if (!address) {
                res.status(400).json({ error: KnownHost.BAD_ADDRESS })
                return
            }
            const session = this.#sessions.create('abierta por el operador')
            void this.#connector.connect(session, address)
            res.status(201).json({ session })
        })

        // Conecta una sesión que ya existe, p. ej. para corregir el puerto o repetir la contraseña.
        router.post('/api/sessions/:id/connect', (req, res) => {
            const address = KnownHost.parse(String(req.body?.address ?? ''))
            if (!address) {
                res.status(400).json({ error: KnownHost.BAD_ADDRESS })
                return
            }
            const session = this.#sessions.get(req.params.id)
            if (!session?.isActive) {
                res.status(404).json({ error: 'Sesión no encontrada o ya cerrada' })
                return
            }
            if (session.connection?.connected || session.connection?.connecting) {
                res.status(409).json({ error: 'Esta sesión ya tiene una conexión abierta o en curso' })
                return
            }
            void this.#connector.connect(session, address)
            res.json({ session })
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
