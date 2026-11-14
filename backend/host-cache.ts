/**
 * @file Caché de los servidores a los que la IA ha pedido conectarse y de las claves SSH generadas para ellos.
 *
 * El gateway no tiene una lista fija de servidores: la IA elige host, puerto y usuario en cada
 * `connect_server`. Aquí solo se recuerda qué servidores se han pedido y si tienen una clave propia,
 * para no volver a pedir la contraseña. Vive en `data/` porque es estado que genera el gateway,
 * no configuración que prepare una persona.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** Servidor recordado. */
export interface HostProfile {
    host: string
    port: number
    username: string
    /** Clave privada guardada para este servidor; vacía si aún no hay ninguna. */
    privateKeyPath: string
    usePty: boolean
    /** Huella de la clave del servidor vista en la primera conexión; vacía si aún no se ha conectado nunca. */
    hostKey?: string
}

interface HostCacheFile {
    hosts: HostProfile[]
}

/** Lee y guarda la caché en un archivo JSON. */
export class HostCache {
    readonly #filePath: string
    #profiles: Map<string, HostProfile> | null = null

    /** @param filePath Ruta absoluta del JSON; se crea al guardar el primer servidor. */
    constructor(filePath: string) {
        this.#filePath = filePath
    }

    /** Etiqueta legible de un servidor: `usuario@host:puerto`. */
    static label(profile: Pick<HostProfile, 'host' | 'port' | 'username'>): string {
        return `${profile.username}@${profile.host}:${profile.port}`
    }

    /** Devuelve el servidor recordado, con su clave si la tiene, o lo crea sin clave. */
    getOrCreate(host: string, port: number, username: string): HostProfile {
        const profiles = this.#load()
        const key = HostCache.label({ host, port, username })
        let profile = profiles.get(key)
        if (!profile) {
            profile = { host, port, username, privateKeyPath: '', usePty: true }
            profiles.set(key, profile)
            this.#save()
        }
        return profile
    }

    /** Guarda la clave generada cuando la persona elige no volver a escribir la contraseña. */
    updatePrivateKeyPath(profile: Pick<HostProfile, 'host' | 'port' | 'username'>, privateKeyPath: string): void {
        const cached = this.#load().get(HostCache.label(profile))
        if (!cached) {
            return
        }
        cached.privateKeyPath = privateKeyPath
        this.#save()
    }

    /** Guarda la huella de la clave del servidor, que se exigirá en las conexiones siguientes. */
    updateHostKey(profile: Pick<HostProfile, 'host' | 'port' | 'username'>, hostKey: string): void {
        const cached = this.#load().get(HostCache.label(profile))
        if (!cached) {
            return
        }
        cached.hostKey = hostKey
        this.#save()
    }

    #load(): Map<string, HostProfile> {
        if (this.#profiles) {
            return this.#profiles
        }
        this.#profiles = new Map()
        try {
            const parsed = JSON.parse(readFileSync(this.#filePath, 'utf8')) as HostCacheFile
            for (const profile of parsed.hosts ?? []) {
                this.#profiles.set(HostCache.label(profile), profile)
            }
        } catch {
            // El archivo aún no existe: se empieza con la caché vacía.
        }
        return this.#profiles
    }

    #save(): void {
        mkdirSync(path.dirname(this.#filePath), { recursive: true })
        const content = JSON.stringify({ hosts: Array.from(this.#load().values()) }, null, 2)
        writeFileSync(this.#filePath, `${content}\n`, 'utf8')
    }
}
