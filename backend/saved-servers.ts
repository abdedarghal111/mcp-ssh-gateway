/**
 * @file Direcciones de servidores que la persona guarda desde el panel para no volver a escribirlas.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * Lista de direcciones `usuario@host:puerto` en un fichero JSON, sin contraseñas. Es solo para el
 * panel: ningún tool MCP la recibe, así que la IA no sabe qué servidores hay guardados.
 */
export class SavedServers {
    readonly #file: string

    /** @param file Fichero JSON de la lista, exista ya o no. */
    constructor(file: string) {
        this.#file = file
    }

    list(): string[] {
        return existsSync(this.#file) ? (JSON.parse(readFileSync(this.#file, 'utf8')) as string[]) : []
    }

    /** Guarda una dirección; si ya estaba, no la repite. */
    add(address: string): void {
        this.#write([...new Set([...this.list(), address])])
    }

    /** Quita una dirección; si no estaba, no hace nada. */
    remove(address: string): void {
        this.#write(this.list().filter((saved) => saved !== address))
    }

    #write(addresses: string[]): void {
        mkdirSync(path.dirname(this.#file), { recursive: true })
        writeFileSync(this.#file, JSON.stringify(addresses, null, 4))
    }
}
