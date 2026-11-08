/**
 * @file Tests de `DiffEngine`: el diff generado y las ediciones preparadas.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DiffEngine } from '../diff-engine.ts'

test('propose genera un diff unificado y deja la edición preparada', () => {
    const staged = new DiffEngine().propose('/etc/nginx/nginx.conf', 'linea 1\nlinea 2\n', 'linea 1\nlinea 2 cambiada\n')

    assert.match(staged.diff, /-linea 2$/m)
    assert.match(staged.diff, /\+linea 2 cambiada$/m)
    assert.equal(staged.path, '/etc/nginx/nginx.conf')
    assert.equal(staged.newContent, 'linea 1\nlinea 2 cambiada\n')
})

test('get recupera la edición por id y clear la borra', () => {
    const diffs = new DiffEngine()
    const staged = diffs.propose('/tmp/archivo.txt', 'viejo', 'nuevo')
    assert.equal(diffs.get(staged.id)?.id, staged.id)

    diffs.clear(staged.id)
    assert.equal(diffs.get(staged.id), undefined)
})

test('get devuelve undefined para un id que no existe', () => {
    assert.equal(new DiffEngine().get('id-inventado'), undefined)
})
