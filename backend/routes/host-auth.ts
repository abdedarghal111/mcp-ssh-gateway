/**
 * @file Ruta REST por la que el panel entrega la contraseña SSH.
 */

import { Router } from 'express'
import type { HostAuth } from '../host-auth.ts'

/**
 * La contraseña va del navegador directamente al backend por esta ruta: nunca pasa por el
 * protocolo MCP, nunca la ve la IA y nunca se registra en logs.
 */
export class HostAuthRoutes {
    readonly #hostAuth: HostAuth

    constructor(hostAuth: HostAuth) {
        this.#hostAuth = hostAuth
    }

    router(): Router {
        const router = Router()

        router.post('/api/pending/:id/ssh-password', (req, res) => {
            const { password, saveKey } = req.body ?? {}
            if (typeof password !== 'string' || password.length === 0) {
                res.status(400).json({ error: 'Falta la contraseña' })
                return
            }
            if (!this.#hostAuth.submitPassword(req.params.id, { password, saveKey: Boolean(saveKey) })) {
                res.status(404).json({ error: 'No encontrado o ya resuelto' })
                return
            }
            res.json({ ok: true })
        })

        return router
    }
}
