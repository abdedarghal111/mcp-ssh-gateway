/**
 * @file Secreto que solo vive cifrado en memoria mientras no se usa.
 */

import crypto from 'node:crypto'

/**
 * Guarda un secreto (p. ej. la contraseña de `sudo`) cifrado con AES-256-GCM y una clave efímera.
 * La clave y el texto en claro se ponen a cero en cuanto dejan de hacer falta; nada se escribe
 * en disco ni en los logs.
 */
export class EphemeralSecret {
    static readonly #TAG_LENGTH = 16

    #key = crypto.randomBytes(32)
    #iv: Buffer | null = null
    #ciphertext: Buffer | null = null

    /** Cifra el secreto y borra el búfer original. */
    set(plain: Buffer): void {
        this.#iv = crypto.randomBytes(16)
        const cipher = crypto.createCipheriv('aes-256-gcm', this.#key, this.#iv)
        const encrypted = Buffer.concat([cipher.update(plain), cipher.final()])
        this.#ciphertext = Buffer.concat([encrypted, cipher.getAuthTag()])
        plain.fill(0)
    }

    /**
     * Descifra el secreto. Quien lo recibe debe ponerlo a cero al terminar.
     * @throws Error si no hay ningún secreto guardado.
     */
    reveal(): Buffer {
        if (!this.#iv || !this.#ciphertext) {
            throw new Error('No hay contraseña sudo almacenada en esta sesión SSH.')
        }
        const tagStart = this.#ciphertext.length - EphemeralSecret.#TAG_LENGTH
        const decipher = crypto.createDecipheriv('aes-256-gcm', this.#key, this.#iv)
        decipher.setAuthTag(this.#ciphertext.subarray(tagStart))
        return Buffer.concat([decipher.update(this.#ciphertext.subarray(0, tagStart)), decipher.final()])
    }

    /** Destruye la clave y el secreto cifrado. */
    destroy(): void {
        this.#key.fill(0)
        this.#ciphertext = null
        this.#iv = null
    }
}
