/**
 * @file Claves SSH generadas que hay en disco: a qué servidor corresponde cada una y su borrado.
 */

import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { KnownHost } from './known-host.ts'

/** Una clave guardada, tal como la ve el panel: nunca incluye la clave privada. */
export interface StoredKey {
    /** Nombre del fichero, que la identifica. */
    file: string
    /** Servidor al que corresponde, o el nombre del fichero si no se puede saber. */
    server: string
    /** Huella SHA256 de la clave pública; vacía si falta su fichero. */
    fingerprint: string
    createdAt: number
}

/** Consulta y borra las claves que crea `SshKeyInstaller`. */
export class KeyStore {
    readonly #keysDir: string

    /** @param keysDir Carpeta de las claves SSH generadas. */
    constructor(keysDir: string) {
        this.#keysDir = keysDir
    }

    list(): StoredKey[] {
        if (!existsSync(this.#keysDir)) {
            return []
        }
        return readdirSync(this.#keysDir).filter((file) => file.endsWith('.key')).map((file) => ({
            file,
            server: KeyStore.#serverOf(file),
            fingerprint: this.#fingerprintOf(file),
            createdAt: statSync(path.join(this.#keysDir, file)).mtimeMs,
        }))
    }

    /**
     * Borra una clave y su parte pública de este equipo; en el servidor sigue autorizada.
     * @returns `false` si no es una de las claves guardadas, para no borrar nunca otro fichero.
     */
    remove(file: string): boolean {
        if (!this.list().some((key) => key.file === file)) {
            return false
        }
        rmSync(path.join(this.#keysDir, file))
        rmSync(path.join(this.#keysDir, `${file}.pub`), { force: true })
        return true
    }

    /** Deshace el nombre que pone `KnownHost.keyPath`: `usuario_host_puerto.key`. */
    static #serverOf(file: string): string {
        const match = /^(.+)_([^_]+)_(\d+)\.key$/.exec(file)
        return match ? `${match[1]}@${match[2]}:${match[3]}` : file
    }

    #fingerprintOf(file: string): string {
        const publicPath = path.join(this.#keysDir, `${file}.pub`)
        if (!existsSync(publicPath)) {
            return ''
        }
        // Formato «tipo clave-en-base64 comentario».
        return KnownHost.fingerprint(Buffer.from(readFileSync(publicPath, 'utf8').split(' ')[1] ?? '', 'base64'))
    }
}
