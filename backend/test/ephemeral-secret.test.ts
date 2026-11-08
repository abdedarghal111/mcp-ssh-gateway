/**
 * @file Tests de `EphemeralSecret`: guardar, revelar y destruir un secreto cifrado en memoria.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EphemeralSecret } from '../ssh/ephemeral-secret.ts'

test('guarda y revela el mismo secreto', () => {
    const secret = new EphemeralSecret()
    const plain = Buffer.from('mi-contraseña-super-secreta', 'utf8')
    secret.set(plain)

    // El búfer original se borra en cuanto se cifra.
    assert.equal(plain.every((byte) => byte === 0), true)
    assert.equal(secret.reveal().toString('utf8'), 'mi-contraseña-super-secreta')
})

test('reveal falla si no se ha guardado nada', () => {
    assert.throws(() => new EphemeralSecret().reveal())
})

test('destroy invalida el secreto guardado', () => {
    const secret = new EphemeralSecret()
    secret.set(Buffer.from('otra-contraseña', 'utf8'))
    secret.destroy()
    assert.throws(() => secret.reveal())
})
