/**
 * @file Tests de `KnownHost` y `HostCache`: se confía en la primera clave del servidor, se rechaza una
 * distinta después y, al reiniciar, solo queda la clave SSH guardada.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HostCache } from '../host-cache.ts'
import { HostKeyMismatchError, KnownHost } from '../ssh/known-host.ts'

const ADDRESS = { host: 'servidor', port: 22, username: 'user' }

/** Carpeta de claves temporal propia de cada prueba. */
function newKeysDir(): string {
    return mkdtempSync(path.join(os.tmpdir(), 'mcp-gateway-test-'))
}

test('fingerprint usa el formato de OpenSSH', () => {
    assert.match(KnownHost.fingerprint(Buffer.from('clave')), /^SHA256:[A-Za-z0-9+/]+$/)
})

test('label es usuario@host:puerto', () => {
    assert.equal(new KnownHost(ADDRESS, '').label, 'user@servidor:22')
})

test('parse lee usuario@host:puerto y sin puerto usa el 22', () => {
    assert.deepEqual(KnownHost.parse(' user@servidor:47213 '), { username: 'user', host: 'servidor', port: 47213 })
    assert.deepEqual(KnownHost.parse('user@servidor'), ADDRESS)
})

test('parse rechaza lo que no es una dirección', () => {
    for (const text of ['', 'servidor', '@servidor', 'user@', 'user@servidor:', 'user@servidor:0', 'user@servidor:70000', 'user@servidor:22 x']) {
        assert.equal(KnownHost.parse(text), null, text)
    }
})

test('la primera clave se acepta y la comparten las sesiones siguientes', () => {
    const cache = new HostCache(newKeysDir())
    const key = Buffer.from('clave-del-servidor')

    assert.equal(cache.getOrCreate(ADDRESS).verifyHostKey(key), null)
    assert.equal(cache.getOrCreate(ADDRESS).hostKey, KnownHost.fingerprint(key))
    assert.equal(cache.getOrCreate(ADDRESS).verifyHostKey(key), null)
})

test('una clave distinta se rechaza con un error que explica qué hacer', () => {
    const known = new HostCache(newKeysDir()).getOrCreate(ADDRESS)
    known.verifyHostKey(Buffer.from('clave-original'))

    const error = known.verifyHostKey(Buffer.from('clave-impostora'))
    assert.ok(error instanceof HostKeyMismatchError)
    assert.match(error.message, /ha cambiado/)
    assert.equal(known.hostKey, KnownHost.fingerprint(Buffer.from('clave-original')))
})

test('usar un servidor no escribe nada en disco y al reiniciar se olvida', () => {
    const keysDir = newKeysDir()
    new HostCache(keysDir).getOrCreate(ADDRESS).verifyHostKey(Buffer.from('clave-del-servidor'))

    assert.deepEqual(readdirSync(keysDir), [])
    assert.equal(new HostCache(keysDir).getOrCreate(ADDRESS).hostKey, undefined)
})

test('la clave SSH guardada se encuentra por la dirección, también tras reiniciar', () => {
    const keysDir = newKeysDir()
    assert.equal(new HostCache(keysDir).getOrCreate(ADDRESS).hasKey, false)

    writeFileSync(path.join(keysDir, 'user_servidor_22.key'), 'clave')
    assert.equal(new HostCache(keysDir).getOrCreate(ADDRESS).hasKey, true)
    assert.equal(new HostCache(keysDir).getOrCreate({ ...ADDRESS, username: 'otro' }).hasKey, false)
})
