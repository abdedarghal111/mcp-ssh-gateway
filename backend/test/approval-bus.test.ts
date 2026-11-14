/**
 * @file Tests de `ApprovalBus` y `PendingAction`: creación, decisión, caducidad, motivo y resultado.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ApprovalBus } from '../approval-bus.ts'
import type { PendingAction } from '../pending-action.ts'

/** Bus con una espera corta, para no aguardar los 5 minutos por defecto en el test de caducidad. */
function newBus(): ApprovalBus {
    return new ApprovalBus(50)
}

test('create deja la acción en estado pending y aparece en list', () => {
    const bus = newBus()
    const action = bus.create({ type: 'run_command', tool: 'run_command', detail: 'ls -la', risk: 'low' })
    assert.equal(action.status, 'pending')
    assert.ok(bus.list().some((p) => p.id === action.id))
})

test('create emite pending:new', () => {
    const bus = newBus()
    return new Promise<void>((resolve) => {
        bus.once('pending:new', (action) => {
            assert.equal(action.detail, 'whoami')
            resolve()
        })
        bus.create({ type: 'run_command', tool: 'run_command', detail: 'whoami', risk: 'low' })
    })
})

test('approve desbloquea waitForDecision y emite pending:resolved', async () => {
    const bus = newBus()
    const action = bus.create({ type: 'run_command', tool: 'run_command', detail: 'df -h', risk: 'low' })
    let resolved: PendingAction | undefined
    bus.once('pending:resolved', (changed) => {
        resolved = changed
    })
    const decision = action.waitForDecision()
    assert.equal(action.approve(), true)
    assert.equal(await decision, 'approved')
    assert.equal(resolved?.id, action.id)
})

test('una acción ya decidida no cambia de decisión', () => {
    const action = newBus().create({ type: 'run_command', tool: 'run_command', detail: 'uname -a', risk: 'low' })
    action.deny()
    assert.equal(action.approve(), false)
    assert.equal(action.status, 'denied')
})

test('waitForDecision devuelve al momento una decisión tomada antes de esperar', async () => {
    const action = newBus().create({ type: 'run_command', tool: 'run_command', detail: 'id', risk: 'low' })
    action.approve()
    assert.equal(await action.waitForDecision(), 'approved')
})

test('createApproved nace aprobado, sin decisión humana', () => {
    const action = newBus().createApproved({ type: 'run_command', tool: 'run_command', detail: 'hostname', risk: 'low' })
    assert.equal(action.status, 'approved')
    assert.equal(action.outcome, undefined)
})

test('attachOutcome adjunta el resultado real y emite pending:updated', () => {
    const bus = newBus()
    const action = bus.createApproved({ type: 'run_command', tool: 'run_command', detail: 'uptime', risk: 'low' })

    let notified: PendingAction | undefined
    bus.once('pending:updated', (updated) => {
        notified = updated
    })

    action.attachOutcome({ output: 'up 3 days', exitCode: 0 })
    assert.equal(action.outcome?.output, 'up 3 days')
    assert.equal(action.outcome?.exitCode, 0)
    assert.equal(notified?.id, action.id)
})

test('waitForDecision caduca si nadie responde a tiempo', async () => {
    const bus = newBus()
    const action = bus.create({ type: 'run_command', tool: 'run_command', detail: 'systemctl restart nginx', risk: 'high' })
    assert.equal(await action.waitForDecision(), 'expired')
    assert.equal(bus.get(action.id)?.status, 'expired')
})

test('denyAllOf deniega solo lo pendiente de esa sesión y desbloquea a quien esperaba', async () => {
    const bus = newBus()
    const mine = bus.create({ type: 'connect_server', sessionId: 'a', tool: 'connect_server', detail: 'x', risk: 'medium' })
    const done = bus.createApproved({ type: 'read_file', sessionId: 'a', tool: 'read_file', detail: '/tmp/x', risk: 'low' })
    const theirs = bus.create({ type: 'run_command', sessionId: 'b', tool: 'run_command', detail: 'ls', risk: 'low' })
    const waiting = mine.waitForDecision()

    bus.denyAllOf('a')
    assert.equal(await waiting, 'denied')
    assert.equal(done.status, 'approved')
    assert.equal(theirs.status, 'pending')
})

test('deny guarda el motivo recortado y denyReasonNote lo prepara para la IA', () => {
    const action = newBus().create({ type: 'run_command', tool: 'run_command', detail: 'rm -rf /tmp/x', risk: 'medium' })
    action.deny('  usa la carpeta del proyecto  ')
    assert.equal(action.denyReason, 'usa la carpeta del proyecto')
    assert.equal(action.denyReasonNote, ' Motivo del operador: «usa la carpeta del proyecto»')
})

test('deny ignora un motivo vacío', () => {
    const action = newBus().create({ type: 'run_command', tool: 'run_command', detail: 'ls', risk: 'low' })
    action.deny('   ')
    assert.equal(action.denyReason, undefined)
    assert.equal(action.denyReasonNote, '')
})

test('toJSON da un objeto plano con el estado, el motivo y el resultado', () => {
    const action = newBus().create({ type: 'run_command', sessionId: 's', tool: 'run_command', detail: 'ls', risk: 'low' })
    action.deny('no')
    const json = JSON.parse(JSON.stringify(action))
    assert.equal(json.status, 'denied')
    assert.equal(json.denyReason, 'no')
    assert.equal(json.sessionId, 's')
})
