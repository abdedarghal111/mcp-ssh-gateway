/**
 * @file Caché de los servidores a los que la IA ha pedido conectarse y de las claves SSH generadas para ellos.
 *
 * El gateway no tiene una lista fija de servidores: la IA elige host, puerto y usuario en cada
 * `connect_server`. Aquí solo se recuerda qué servidores se han pedido, su huella y si tienen una
 * clave propia, para no volver a pedir la contraseña. Vive en `data/` porque es estado que genera el
 * gateway, no configuración que prepare una persona.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { KnownHost, type HostAddress, type KnownHostData } from './ssh/known-host.ts'

interface HostCacheFile {
    hosts: KnownHostData[]
}

/** Lee y guarda la caché en un archivo JSON; cada servidor guarda solo sus propios cambios. */
export class HostCache {
    readonly #filePath: string
    #hosts: Map<string, KnownHost> | null = null

    /** @param filePath Ruta absoluta del JSON; se crea al guardar el primer servidor. */
    constructor(filePath: string) {
        this.#filePath = filePath
    }

    /** Devuelve el servidor recordado, con su clave y su huella si las tiene, o lo crea sin nada. */
    getOrCreate(address: HostAddress): KnownHost {
        const hosts = this.#load()
        const label = KnownHost.label(address)
        let known = hosts.get(label)
        if (!known) {
            known = this.#track({ ...address, privateKeyPath: '' })
            hosts.set(label, known)
            this.#save()
        }
        return known
    }

    #load(): Map<string, KnownHost> {
        if (this.#hosts) {
            return this.#hosts
        }
        this.#hosts = new Map()
        try {
            const parsed = JSON.parse(readFileSync(this.#filePath, 'utf8')) as HostCacheFile
            for (const data of parsed.hosts ?? []) {
                const known = this.#track(data)
                this.#hosts.set(known.label, known)
            }
        } catch {
            // El archivo aún no existe: se empieza con la caché vacía.
        }
        return this.#hosts
    }

    /** Crea el servidor de modo que cada cambio suyo se guarde en disco. */
    #track(data: KnownHostData): KnownHost {
        return new KnownHost(data, () => this.#save())
    }

    #save(): void {
        mkdirSync(path.dirname(this.#filePath), { recursive: true })
        const content = JSON.stringify({ hosts: Array.from(this.#load().values()) }, null, 2)
        writeFileSync(this.#filePath, `${content}\n`, 'utf8')
    }
}
