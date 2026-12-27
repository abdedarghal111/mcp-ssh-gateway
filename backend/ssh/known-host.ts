/**
 * @file Un servidor en uso: su dirección, el fichero de su clave propia y la huella de su clave pública.
 */

import crypto from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'

/** La clave del servidor no es la que se vio antes: puede ser un impostor y no se le envía nada. */
export class HostKeyMismatchError extends Error {
    constructor(label: string, expected: string, received: string) {
        super(
            `La clave del servidor ${label} ha cambiado (se esperaba ${expected} y se recibió ${received}). `
            + 'Puede ser un servidor suplantado, así que no se ha enviado ninguna credencial. Si el cambio es '
            + 'legítimo (servidor reinstalado), el operador tiene que reiniciar el gateway antes de volver a conectar.',
        )
        this.name = 'HostKeyMismatchError'
    }
}

/** Dirección de un servidor SSH. */
export interface HostAddress {
    host: string
    port: number
    username: string
}

/**
 * Servidor al que se conecta el gateway. En disco solo puede tener su clave SSH, cuyo nombre sale de
 * la dirección; la huella vive en memoria y se olvida al apagar.
 */
export class KnownHost implements HostAddress {
    readonly host: string
    readonly port: number
    readonly username: string
    /** Fichero de la clave propia de este servidor, exista ya o no. */
    readonly keyPath: string
    #hostKey: string | undefined

    /** @param keysDir Carpeta de las claves SSH generadas. */
    constructor(address: HostAddress, keysDir: string) {
        this.host = address.host
        this.port = address.port
        this.username = address.username
        this.keyPath = path.join(keysDir, `${this.label.replace(/[^a-zA-Z0-9._-]/g, '_')}.key`)
    }

    /** Etiqueta legible de un servidor: `usuario@host:puerto`. */
    static label(address: HostAddress): string {
        return `${address.username}@${address.host}:${address.port}`
    }

    /** Huella SHA256 de una clave pública, en el mismo formato que muestra OpenSSH. */
    static fingerprint(key: Buffer): string {
        return `SHA256:${crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`
    }

    get label(): string {
        return KnownHost.label(this)
    }

    /** Si ya hay una clave guardada para no pedir la contraseña. */
    get hasKey(): boolean {
        return existsSync(this.keyPath)
    }

    get hostKey(): string | undefined {
        return this.#hostKey
    }

    /** Fija la huella que se exigirá en las conexiones siguientes, hasta que se apague el gateway. */
    pinHostKey(fingerprint: string): void {
        this.#hostKey = fingerprint
    }

    /**
     * Comprueba la clave que presenta el servidor antes de autenticarse: se confía en la primera que
     * se ve tras arrancar y se exige la misma después.
     * @returns `null` si se acepta, o el error que explica el rechazo.
     */
    verifyHostKey(key: Buffer): HostKeyMismatchError | null {
        const received = KnownHost.fingerprint(key)
        if (!this.#hostKey) {
            this.pinHostKey(received)
            return null
        }
        if (this.#hostKey === received) {
            return null
        }
        return new HostKeyMismatchError(this.label, this.#hostKey, received)
    }
}
