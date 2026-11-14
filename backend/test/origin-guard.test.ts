/**
 * @file Tests de `OriginGuard`: el panel propio pasa; otras webs y el DNS rebinding, no.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OriginGuard } from '../lib/origin-guard.ts'

test('sin Origin (curl, el cliente MCP) se acepta', () => {
    assert.equal(new OriginGuard('127.0.0.1').allows({ host: 'localhost:4000' }), true)
})

test('el panel servido por el propio backend se acepta', () => {
    assert.equal(new OriginGuard('127.0.0.1').allows({ host: 'localhost:4000', origin: 'http://localhost:4000' }), true)
})

test('el panel de Vite en otro puerto local se acepta', () => {
    assert.equal(new OriginGuard('127.0.0.1').allows({ host: 'localhost:4000', origin: 'http://localhost:5173' }), true)
})

test('una web ajena se rechaza', () => {
    assert.equal(new OriginGuard('127.0.0.1').allows({ host: 'localhost:4000', origin: 'https://evil.example' }), false)
})

test('escuchando en local, un Host que no es local se rechaza (DNS rebinding)', () => {
    const guard = new OriginGuard('127.0.0.1')
    assert.equal(guard.allows({ host: 'evil.example:4000', origin: 'http://evil.example:4000' }), false)
    assert.equal(guard.allows({ host: 'evil.example:4000' }), false)
})

test('sin cabecera Host se rechaza', () => {
    assert.equal(new OriginGuard('127.0.0.1').allows({}), false)
})

test('escuchando en la red, se acepta el mismo origen y se rechaza otro', () => {
    const guard = new OriginGuard('0.0.0.0')
    assert.equal(guard.allows({ host: 'gateway.lan:4000', origin: 'http://gateway.lan:4000' }), true)
    assert.equal(guard.allows({ host: 'gateway.lan:4000', origin: 'http://localhost:5173' }), false)
})
