/**
 * @file Rutas REST de los servidores guardados y de las claves SSH, que solo usa el panel.
 */

import { Router, type Response } from 'express'
import type { SavedServers } from '../saved-servers.ts'
import type { KeyStore } from '../ssh/key-store.ts'
import { KnownHost } from '../ssh/known-host.ts'

/** Rutas de `/api/servers` y `/api/keys`. Todas responden con las dos listas al día. */
export class ServerRoutes {
    readonly #saved: SavedServers
    readonly #keys: KeyStore

    constructor(saved: SavedServers, keys: KeyStore) {
        this.#saved = saved
        this.#keys = keys
    }

    router(): Router {
        const router = Router()

        router.get('/api/servers', (_req, res) => {
            this.#respond(res)
        })

        router.post('/api/servers', (req, res) => {
            const address = KnownHost.parse(String(req.body?.address ?? ''))
            if (!address) {
                res.status(400).json({ error: KnownHost.BAD_ADDRESS })
                return
            }
            this.#saved.add(KnownHost.label(address))
            this.#respond(res)
        })

        router.post('/api/servers/remove', (req, res) => {
            this.#saved.remove(String(req.body?.address ?? ''))
            this.#respond(res)
        })

        router.post('/api/keys/remove', (req, res) => {
            if (!this.#keys.remove(String(req.body?.file ?? ''))) {
                res.status(404).json({ error: 'Esa clave ya no existe' })
                return
            }
            this.#respond(res)
        })

        return router
    }

    #respond(res: Response): void {
        res.json({ servers: this.#saved.list(), keys: this.#keys.list() })
    }
}
