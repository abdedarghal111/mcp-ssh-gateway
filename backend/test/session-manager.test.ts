/**
 * @file Tests de `SessionManager`: creación, cierre, validación, caducidad y comandos aprobados «siempre».
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { SessionManager } from '../session-manager.ts'

/** Gestor con límites holgados salvo los que cambie cada prueba. */
function newManager(overrides: { sessionTimeoutMs?: number; sessionMaxCalls?: number; sessionInactivityMs?: number } = {}): SessionManager {
    return new SessionManager({ sessionTimeoutMs: 60_000, sessionMaxCalls: 1000, sessionInactivityMs: 60_000, ...overrides })
}

test('create genera un token y la sesión aparece activa en list', () => {
    const sessions = newManager()
    const session = sessions.create('probar cosas')
    assert.ok(session.token.length > 0)
    assert.equal(session.status, 'active')
    assert.ok(sessions.list().some((s) => s.id === session.id))
})

test('toPublic quita el token y conserva el resto de la sesión', () => {
    const session = newManager().create('probar cosas')
    const visible = SessionManager.toPublic(session)
    assert.equal('token' in visible, false)
    assert.equal(visible.id, session.id)
    assert.equal(visible.reason, session.reason)
})

test('close marca la sesión como cerrada pero la deja visible', () => {
    const sessions = newManager()
    const session = sessions.create('para cerrar')
    const closed = sessions.close(session.id, 'closed_by_tool')
    assert.equal(closed?.status, 'closed')
    assert.equal(closed?.closedReason, 'closed_by_tool')

    // No se borra: queda en solo lectura.
    assert.ok(sessions.get(session.id))
    assert.ok(sessions.list().some((s) => s.id === session.id && s.status === 'closed'))
})

test('close devuelve undefined si no existe o ya estaba cerrada', () => {
    const sessions = newManager()
    assert.equal(sessions.close('id-inventado', 'closed_by_operator'), undefined)

    const session = sessions.create('se cierra dos veces')
    sessions.close(session.id, 'closed_by_tool')
    assert.equal(sessions.close(session.id, 'closed_by_operator'), undefined)
})

test('una sesión cerrada ya no pasa requireValid', () => {
    const sessions = newManager()
    const session = sessions.create('cerrada, no usable')
    sessions.close(session.id, 'closed_by_tool')
    assert.throws(() => sessions.requireValid(session.token), /no encontrada o cerrada/)
})

test('requireValid acepta un token válido y descuenta una llamada', () => {
    const sessions = newManager()
    const session = sessions.create('otra razón')
    const before = session.callsRemaining
    assert.equal(sessions.requireValid(session.token).callsRemaining, before - 1)
})

test('requireValid rechaza un token vacío o inexistente', () => {
    const sessions = newManager()
    assert.throws(() => sessions.requireValid(undefined), /Falta el parámetro token/)
    assert.throws(() => sessions.requireValid('token-inventado'), /Sesión no encontrada/)
})

test('isAlwaysApproved es false hasta marcarlo, y va por sesión', () => {
    const sessions = newManager()
    const sessionA = sessions.create('A')
    const sessionB = sessions.create('B')
    assert.equal(sessions.isAlwaysApproved(sessionA.id, 'ls -la'), false)

    sessions.markAlwaysApproved(sessionA.id, 'ls -la')
    assert.equal(sessions.isAlwaysApproved(sessionA.id, 'ls -la'), true)
    assert.equal(sessions.isAlwaysApproved(sessionA.id, 'cat /etc/hosts'), false, 'solo ese comando exacto')
    assert.equal(sessions.isAlwaysApproved(sessionB.id, 'ls -la'), false, 'no se comparte entre sesiones')
})

test('cerrar la sesión olvida sus comandos aprobados «siempre»', () => {
    const sessions = newManager()
    const session = sessions.create('se cierra y se olvida')
    sessions.markAlwaysApproved(session.id, 'whoami')
    assert.equal(sessions.isAlwaysApproved(session.id, 'whoami'), true)

    sessions.close(session.id, 'closed_by_tool')
    assert.equal(sessions.isAlwaysApproved(session.id, 'whoami'), false)
})

test('requireValid cierra la sesión al agotar las llamadas', () => {
    const sessions = newManager({ sessionMaxCalls: 2 })
    const session = sessions.create('se va a agotar')
    sessions.requireValid(session.token)
    sessions.requireValid(session.token)
    assert.throws(() => sessions.requireValid(session.token), /Límite de llamadas/)
    // Ya está cerrada: la siguiente llamada da «no encontrada», no otra vez «límite».
    assert.throws(() => sessions.requireValid(session.token), /Sesión no encontrada/)
})

test('requireValid rechaza una sesión caducada por tiempo', async () => {
    const sessions = newManager({ sessionTimeoutMs: 50 })
    const session = sessions.create('va a caducar')
    await sleep(80)
    assert.throws(() => sessions.requireValid(session.token), /Sesión expirada/)
})

test('requireValid rechaza una sesión inactiva demasiado tiempo', async () => {
    const sessions = newManager({ sessionInactivityMs: 50 })
    const session = sessions.create('se queda inactiva')
    await sleep(80)
    assert.throws(() => sessions.requireValid(session.token), /inactiva por demasiado tiempo/)
})

test('una sesión con un trabajo en curso no se cierra por inactividad', async () => {
    const sessions = newManager({ sessionInactivityMs: 50 })
    const session = sessions.create('ejecuta algo largo')
    const endWork = sessions.beginWork(session.id)
    await sleep(80)
    assert.doesNotThrow(() => sessions.requireValid(session.token))
    endWork()
})

test('al terminar el trabajo la inactividad cuenta desde ese momento', async () => {
    const sessions = newManager({ sessionInactivityMs: 50 })
    const session = sessions.create('termina un comando largo')
    const endWork = sessions.beginWork(session.id)
    await sleep(80)
    endWork()
    assert.doesNotThrow(() => sessions.requireValid(session.token))
    await sleep(80)
    assert.throws(() => sessions.requireValid(session.token), /inactiva por demasiado tiempo/)
})
