/**
 * @file Un servidor recordado: su dirección, la clave propia guardada para él y la huella de su clave pública.
 */

import crypto from 'node:crypto'

/** La clave del servidor no es la que se guardó: puede ser un impostor y no se le envía nada. */
export class HostKeyMismatchError extends Error {
    constructor(label: string, expected: string, received: string) {
        super(
            `La clave del servidor ${label} ha cambiado (se esperaba ${expected} y se recibió ${received}). `
            + 'Puede ser un servidor suplantado, así que no se ha enviado ninguna credencial. Si el cambio es '
            + 'legítimo (servidor reinstalado), borra su "hostKey" de data/hosts-cache.json y vuelve a conectar.',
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

/** Lo que se guarda de cada servidor en `data/hosts-cache.json`. */
export interface KnownHostData extends HostAddress {
    /** Clave privada guardada para este servidor; vacía si aún no hay ninguna. */
    privateKeyPath: string
    /** Huella de la clave del servidor vista en la primera conexión; falta si nunca se ha conectado. */
    hostKey?: string
}

/**
 * Servidor recordado. Cada cambio avisa a quien lo guarda, así nadie tiene que acordarse de
 * actualizar la caché a mano.
 */
export class KnownHost implements HostAddress {
    readonly host: string
    readonly port: number
    readonly username: string
    #privateKeyPath: string
    #hostKey: string | undefined
    readonly #onChange: () => void

    /** @param onChange Se llama tras cada cambio, para guardarlo. */
    constructor(data: KnownHostData, onChange: () => void = () => undefined) {
        this.host = data.host
        this.port = data.port
        this.username = data.username
        this.#privateKeyPath = data.privateKeyPath ?? ''
        this.#hostKey = data.hostKey
        this.#onChange = onChange
    }

    /** Etiqueta legible de un servidor: `usuario@host:puerto`. También es su clave en la caché. */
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

    get privateKeyPath(): string {
        return this.#privateKeyPath
    }

    get hostKey(): string | undefined {
        return this.#hostKey
    }

    /** Guarda la clave propia generada para no volver a pedir la contraseña. */
    setPrivateKey(privateKeyPath: string): void {
        this.#privateKeyPath = privateKeyPath
        this.#onChange()
    }

    /** Fija la huella que se exigirá en las conexiones siguientes. */
    pinHostKey(fingerprint: string): void {
        this.#hostKey = fingerprint
        this.#onChange()
    }

    /**
     * Comprueba la clave que presenta el servidor antes de autenticarse: se confía en la primera y
     * se exige la misma después. Así ninguna credencial llega a un servidor distinto.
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

    /** Datos que se guardan en disco. */
    toJSON(): KnownHostData {
        return {
            host: this.host,
            port: this.port,
            username: this.username,
            privateKeyPath: this.#privateKeyPath,
            hostKey: this.#hostKey,
        }
    }
}
