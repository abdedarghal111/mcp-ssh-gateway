/**
 * @file Tests de `SavedServers` y `KeyStore`: lo que la persona guarda en disco y borra desde el panel.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SavedServers } from '../saved-servers.ts'
import { KeyStore } from '../ssh/key-store.ts'
import { KnownHost } from '../ssh/known-host.ts'

/** Carpeta temporal propia de cada prueba. */
function newDir(): string {
    return mkdtempSync(path.join(os.tmpdir(), 'mcp-gateway-test-'))
}

test('los servidores guardados no se repiten y siguen ahí al reiniciar', () => {
    const file = path.join(newDir(), 'data', 'servers.json')
    const saved = new SavedServers(file)
    assert.deepEqual(saved.list(), [])

    saved.add('user@uno:22')
    saved.add('user@dos:47213')
    saved.add('user@uno:22')
    assert.deepEqual(new SavedServers(file).list(), ['user@uno:22', 'user@dos:47213'])

    saved.remove('user@uno:22')
    assert.deepEqual(new SavedServers(file).list(), ['user@dos:47213'])
})

test('cada clave dice a qué servidor corresponde, sin enseñar la clave privada', () => {
    const dir = newDir()
    const { keyPath } = new KnownHost({ username: 'mi_usuario', host: 'abderra.es', port: 47213 }, dir)
    writeFileSync(keyPath, 'CLAVE-PRIVADA')
    writeFileSync(`${keyPath}.pub`, `ssh-ed25519 ${Buffer.from('publica').toString('base64')} mcp-gateway\n`)

    const keys = new KeyStore(dir).list()
    assert.equal(keys.length, 1)
    assert.equal(keys[0].server, 'mi_usuario@abderra.es:47213')
    assert.equal(keys[0].fingerprint, KnownHost.fingerprint(Buffer.from('publica')))
    assert.doesNotMatch(JSON.stringify(keys), /CLAVE-PRIVADA/)
})

test('borrar una clave quita sus dos ficheros y el servidor deja de tener clave', () => {
    const dir = newDir()
    const host = new KnownHost({ username: 'user', host: 'servidor', port: 22 }, dir)
    writeFileSync(host.keyPath, 'privada')
    writeFileSync(`${host.keyPath}.pub`, 'ssh-ed25519 AAAA')

    assert.equal(new KeyStore(dir).remove(path.basename(host.keyPath)), true)
    assert.equal(host.hasKey, false)
    assert.equal(existsSync(`${host.keyPath}.pub`), false)
})

test('no se puede borrar un fichero que no sea una de las claves', () => {
    const dir = newDir()
    const outside = path.join(dir, 'fuera.key')
    writeFileSync(outside, 'otra cosa')

    const store = new KeyStore(path.join(dir, 'generated_keys'))
    assert.equal(store.remove('../fuera.key'), false)
    assert.equal(existsSync(outside), true)
})
