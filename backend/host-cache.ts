/**
 * @file Servidores a los que la IA ha pedido conectarse desde que arrancó el gateway.
 *
 * El gateway no tiene una lista fija de servidores: la IA elige host, puerto y usuario en cada
 * `connect_server`. Se recuerdan solo en memoria, así que al apagarlo no queda rastro de ellos.
 */

import { KnownHost, type HostAddress } from './ssh/known-host.ts'

/** Reúne los servidores usados, para que todas las sesiones compartan la huella de cada uno. */
export class HostCache {
    readonly #keysDir: string
    readonly #hosts = new Map<string, KnownHost>()

    /** @param keysDir Carpeta de las claves SSH generadas. */
    constructor(keysDir: string) {
        this.#keysDir = keysDir
    }

    /** Devuelve el servidor si ya se ha usado desde el arranque, o lo crea. */
    getOrCreate(address: HostAddress): KnownHost {
        const label = KnownHost.label(address)
        let known = this.#hosts.get(label)
        if (!known) {
            known = new KnownHost(address, this.#keysDir)
            this.#hosts.set(label, known)
        }
        return known
    }
}
