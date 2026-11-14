/**
 * @file Tests de `KnownHost` y `HostCache`: se confía en la primera clave del servidor, se rechaza una
 * distinta después y cada cambio queda guardado en disco.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HostCache } from '../host-cache.ts'
import { HostKeyMismatchError, KnownHost } from '../ssh/known-host.ts'

const ADDRESS = { host: 'servidor', port: 22, username: 'user' }

/** Caché nueva en una carpeta temporal propia de cada prueba. */
function newCache(): { cache: HostCache; filePath: string } {
    const filePath = path.join(mkdtempSync(path.join(os.tmpdir(), 'mcp-gateway-test-')), 'hosts-cache.json')
    return { cache: new HostCache(filePath), filePath }
}

test('fingerprint usa el formato de OpenSSH', () => {
    assert.match(KnownHost.fingerprint(Buffer.from('clave')), /^SHA256:[A-Za-z0-9+/]+$/)
})

test('label es usuario@host:puerto', () => {
    assert.equal(new KnownHost({ ...ADDRESS, privateKeyPath: '' }).label, 'user@servidor:22')
})

test('la primera clave se acepta y se guarda en la caché', () => {
    const { cache, filePath } = newCache()
    const known = cache.getOrCreate(ADDRESS)
    const key = Buffer.from('clave-del-servidor')

    assert.equal(known.verifyHostKey(key), null)
    assert.equal(known.hostKey, KnownHost.fingerprint(key))
    assert.match(readFileSync(filePath, 'utf8'), /"hostKey": "SHA256:/)
})

test('la misma clave se acepta en las conexiones siguientes', () => {
    const known = newCache().cache.getOrCreate(ADDRESS)
    known.verifyHostKey(Buffer.from('clave-del-servidor'))
    assert.equal(known.verifyHostKey(Buffer.from('clave-del-servidor')), null)
})

test('una clave distinta se rechaza con un error que explica qué hacer', () => {
    const known = newCache().cache.getOrCreate(ADDRESS)
    known.verifyHostKey(Buffer.from('clave-original'))

    const error = known.verifyHostKey(Buffer.from('clave-impostora'))
    assert.ok(error instanceof HostKeyMismatchError)
    assert.match(error.message, /ha cambiado/)
    assert.equal(known.hostKey, KnownHost.fingerprint(Buffer.from('clave-original')))
})

test('la clave propia y la huella sobreviven a releer la caché', () => {
    const { cache, filePath } = newCache()
    const known = cache.getOrCreate(ADDRESS)
    known.setPrivateKey('/claves/servidor.key')
    known.pinHostKey('SHA256:huella')

    const reread = new HostCache(filePath).getOrCreate(ADDRESS)
    assert.equal(reread.privateKeyPath, '/claves/servidor.key')
    assert.equal(reread.hostKey, 'SHA256:huella')
})
