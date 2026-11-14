/**
 * @file Comprobación del origen de las peticiones, para que una web ajena no pueda usar el panel.
 */

import type { IncomingHttpHeaders } from 'node:http'
import type { RequestHandler } from 'express'

/**
 * Rechaza las peticiones que un navegador hace desde otra web (con la cabecera `Origin` de otro
 * sitio) y, si el gateway solo escucha en local, las que llegan con un `Host` que no es local
 * (DNS rebinding). Sin `Origin` no es un navegador (curl, el cliente MCP) y se acepta: un
 * navegador siempre la envía al abrir un WebSocket y en las peticiones entre orígenes.
 */
export class OriginGuard {
    static readonly #LOCAL_BIND_HOSTS = ['localhost', '127.0.0.1', '::1']
    static readonly #LOCAL_HOSTNAMES = ['localhost', '127.0.0.1', '[::1]']

    readonly #localOnly: boolean

    /** @param bindHost Interfaz en la que escucha el gateway. */
    constructor(bindHost: string) {
        this.#localOnly = OriginGuard.#LOCAL_BIND_HOSTS.includes(bindHost)
    }

    /** Indica si la petición puede pasar. */
    allows(headers: IncomingHttpHeaders): boolean {
        const host = headers.host
        if (!host) {
            return false
        }
        const isLocalHost = OriginGuard.#LOCAL_HOSTNAMES.includes(OriginGuard.#hostname(`http://${host}`))
        if (this.#localOnly && !isLocalHost) {
            return false
        }
        const origin = headers.origin
        if (!origin) {
            return true
        }
        if (OriginGuard.#host(origin) === host) {
            return true
        }
        // En desarrollo el panel corre en otro puerto local (Vite) y llega por su proxy.
        return this.#localOnly && OriginGuard.#LOCAL_HOSTNAMES.includes(OriginGuard.#hostname(origin))
    }

    /** Middleware de Express que responde 403 a lo que no pasa la comprobación. */
    middleware(): RequestHandler {
        return (req, res, next) => {
            if (!this.allows(req.headers)) {
                res.status(403).json({ error: 'Origen no permitido' })
                return
            }
            next()
        }
    }

    static #hostname(url: string): string {
        try {
            return new URL(url).hostname
        } catch {
            return ''
        }
    }

    static #host(url: string): string {
        try {
            return new URL(url).host
        } catch {
            return ''
        }
    }
}
