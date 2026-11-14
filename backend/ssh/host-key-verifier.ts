/**
 * @file Verificación de la clave del servidor SSH: se confía en la primera y se exige la misma después.
 */

import crypto from 'node:crypto'
import { HostCache, type HostProfile } from '../host-cache.ts'

/** La clave del servidor no es la que se guardó: puede ser un impostor y no se envía nada. */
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

/**
 * Comprueba la clave que presenta el servidor antes de autenticarse, de modo que ni la contraseña
 * ni la clave privada lleguen nunca a un servidor distinto del de la primera conexión.
 */
export class HostKeyVerifier {
    readonly #hostCache: HostCache

    constructor(hostCache: HostCache) {
        this.#hostCache = hostCache
    }

    /** Huella SHA256 de una clave pública, en el mismo formato que muestra OpenSSH. */
    static fingerprint(key: Buffer): string {
        return `SHA256:${crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`
    }

    /**
     * Acepta la clave si coincide con la guardada, o la guarda si es la primera vez.
     * @returns `null` si se acepta, o el error que explica el rechazo.
     */
    check(profile: HostProfile, key: Buffer): HostKeyMismatchError | null {
        const received = HostKeyVerifier.fingerprint(key)
        if (!profile.hostKey) {
            profile.hostKey = received
            this.#hostCache.updateHostKey(profile, received)
            return null
        }
        if (profile.hostKey === received) {
            return null
        }
        return new HostKeyMismatchError(HostCache.label(profile), profile.hostKey, received)
    }
}
