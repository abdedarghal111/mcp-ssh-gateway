/**
 * @file Tests de `DiffEngine`: el diff generado, las ediciones preparadas y a quién pertenecen.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DiffEngine } from '../diff-engine.ts'

const OWNER = { sessionId: 'sesion-a', host: 'user@host-x:22' }

test('propose genera un diff unificado y deja la edición preparada', () => {
    const staged = new DiffEngine().propose(OWNER, '/etc/nginx/nginx.conf', 'linea 1\nlinea 2\n', 'linea 1\nlinea 2 cambiada\n')

    assert.match(staged.diff, /-linea 2$/m)
    assert.match(staged.diff, /\+linea 2 cambiada$/m)
    assert.equal(staged.path, '/etc/nginx/nginx.conf')
    assert.equal(staged.newContent, 'linea 1\nlinea 2 cambiada\n')
    assert.equal(staged.originalHash, DiffEngine.hash('linea 1\nlinea 2\n'))
})

test('get recupera la edición por id y clear la borra', () => {
    const diffs = new DiffEngine()
    const staged = diffs.propose(OWNER, '/tmp/archivo.txt', 'viejo', 'nuevo')
    assert.equal(diffs.get(staged.id, OWNER)?.id, staged.id)

    diffs.clear(staged.id)
    assert.equal(diffs.get(staged.id, OWNER), undefined)
})

test('get devuelve undefined para un id que no existe', () => {
    assert.equal(new DiffEngine().get('id-inventado', OWNER), undefined)
})

test('get no entrega la edición a otra sesión ni contra otro servidor', () => {
    const diffs = new DiffEngine()
    const staged = diffs.propose(OWNER, '/tmp/archivo.txt', 'viejo', 'nuevo')
    assert.equal(diffs.get(staged.id, { ...OWNER, sessionId: 'sesion-b' }), undefined)
    assert.equal(diffs.get(staged.id, { ...OWNER, host: 'user@host-y:22' }), undefined)
})

test('clearSession olvida solo las ediciones de esa sesión', () => {
    const diffs = new DiffEngine()
    const mine = diffs.propose(OWNER, '/tmp/a', 'a', 'b')
    const other = { sessionId: 'sesion-b', host: OWNER.host }
    const theirs = diffs.propose(other, '/tmp/b', 'a', 'b')

    diffs.clearSession(OWNER.sessionId)
    assert.equal(diffs.get(mine.id, OWNER), undefined)
    assert.equal(diffs.get(theirs.id, other)?.id, theirs.id)
})
