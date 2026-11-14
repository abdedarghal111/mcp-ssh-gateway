/**
 * @file Tests de `HostKeyVerifier`: se confía en la primera clave y se rechaza una distinta después.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HostCache } from '../host-cache.ts'
import { HostKeyMismatchError, HostKeyVerifier } from '../ssh/host-key-verifier.ts'

/** Caché nueva en una carpeta temporal propia de cada prueba. */
function newCache(): { cache: HostCache; filePath: string } {
    const filePath = path.join(mkdtempSync(path.join(os.tmpdir(), 'mcp-gateway-test-')), 'hosts-cache.json')
    return { cache: new HostCache(filePath), filePath }
}

test('fingerprint usa el formato de OpenSSH', () => {
    assert.match(HostKeyVerifier.fingerprint(Buffer.from('clave')), /^SHA256:[A-Za-z0-9+/]+$/)
})

test('la primera clave se acepta y se guarda en la caché', () => {
    const { cache, filePath } = newCache()
    const profile = cache.getOrCreate('servidor', 22, 'user')
    const key = Buffer.from('clave-del-servidor')

    assert.equal(new HostKeyVerifier(cache).check(profile, key), null)
    assert.equal(profile.hostKey, HostKeyVerifier.fingerprint(key))
    assert.match(readFileSync(filePath, 'utf8'), /"hostKey": "SHA256:/)
})

test('la misma clave se acepta en las conexiones siguientes', () => {
    const { cache } = newCache()
    const verifier = new HostKeyVerifier(cache)
    const profile = cache.getOrCreate('servidor', 22, 'user')
    verifier.check(profile, Buffer.from('clave-del-servidor'))
    assert.equal(verifier.check(profile, Buffer.from('clave-del-servidor')), null)
})

test('una clave distinta se rechaza con un error que explica qué hacer', () => {
    const { cache } = newCache()
    const verifier = new HostKeyVerifier(cache)
    const profile = cache.getOrCreate('servidor', 22, 'user')
    verifier.check(profile, Buffer.from('clave-original'))

    const error = verifier.check(profile, Buffer.from('clave-impostora'))
    assert.ok(error instanceof HostKeyMismatchError)
    assert.match(error.message, /ha cambiado/)
    assert.equal(profile.hostKey, HostKeyVerifier.fingerprint(Buffer.from('clave-original')))
})
