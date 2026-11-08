/**
 * @file Tests de `SudoPrompt`: reconocer la petición de contraseña de sudo sin falsos positivos.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SudoPrompt } from '../ssh/sudo-prompt.ts'

test('detecta el prompt estándar de sudo', () => {
    assert.equal(SudoPrompt.detect('[sudo] password for abderra: '), true)
    assert.equal(SudoPrompt.detect('algo antes\n[sudo] password for root:\n'), true)
})

test("detecta el prompt genérico 'Password:'", () => {
    assert.equal(SudoPrompt.detect('Password:'), true)
    assert.equal(SudoPrompt.detect('salida normal\nPassword: '), true)
})

test('no detecta falsos positivos en una salida normal', () => {
    assert.equal(SudoPrompt.detect('total 24\ndrwxr-xr-x  2 user user 4096 ene  1 00:00 .'), false)
    assert.equal(SudoPrompt.detect('la contraseña no es esto'), false)
})
