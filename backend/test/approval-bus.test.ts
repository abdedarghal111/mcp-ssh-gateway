/**
 * @file Tests de `ApprovalBus`: creación, decisión, caducidad y resultado de los pendientes.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ApprovalBus, type PendingItem } from '../approval-bus.ts'

/** Bus con una espera corta, para no aguardar los 5 minutos por defecto en el test de caducidad. */
function newBus(): ApprovalBus {
    return new ApprovalBus(50)
}

test('create deja el pendiente en estado pending y aparece en list', () => {
    const bus = newBus()
    const item = bus.create({ type: 'run_command', tool: 'run_command', detail: 'ls -la', risk: 'low' })
    assert.equal(item.status, 'pending')
    assert.ok(bus.list().some((p) => p.id === item.id))
})

test('create emite pending:new', () => {
    const bus = newBus()
    return new Promise<void>((resolve) => {
        bus.once('pending:new', (item) => {
            assert.equal(item.detail, 'whoami')
            resolve()
        })
        bus.create({ type: 'run_command', tool: 'run_command', detail: 'whoami', risk: 'low' })
    })
})

test('resolve desbloquea waitForDecision con approved', async () => {
    const bus = newBus()
    const item = bus.create({ type: 'run_command', tool: 'run_command', detail: 'df -h', risk: 'low' })
    const decision = bus.waitForDecision(item.id)
    assert.equal(bus.resolve(item.id, 'approved')?.status, 'approved')
    assert.equal(await decision, 'approved')
})

test('resolve devuelve undefined si el id no existe o ya se resolvió', () => {
    const bus = newBus()
    assert.equal(bus.resolve('no-existe', 'approved'), undefined)

    const item = bus.create({ type: 'run_command', tool: 'run_command', detail: 'uname -a', risk: 'low' })
    bus.resolve(item.id, 'denied')
    assert.equal(bus.resolve(item.id, 'approved'), undefined)
})

test('createApproved nace aprobado, sin decisión humana', () => {
    const item = newBus().createApproved({ type: 'run_command', tool: 'run_command', detail: 'hostname', risk: 'low' })
    assert.equal(item.status, 'approved')
    assert.equal(item.outcome, undefined)
})

test('attachOutcome adjunta el resultado real y emite pending:updated', () => {
    const bus = newBus()
    const item = bus.createApproved({ type: 'run_command', tool: 'run_command', detail: 'uptime', risk: 'low' })

    let notified: PendingItem | undefined
    bus.once('pending:updated', (updated) => {
        notified = updated
    })

    const updated = bus.attachOutcome(item.id, { output: 'up 3 days', exitCode: 0 })
    assert.equal(updated?.outcome?.output, 'up 3 days')
    assert.equal(updated?.outcome?.exitCode, 0)
    assert.equal(notified?.id, item.id)
})

test('attachOutcome devuelve undefined si el id no existe', () => {
    assert.equal(newBus().attachOutcome('id-inventado', { output: 'x' }), undefined)
})

test('waitForDecision caduca si nadie responde a tiempo', async () => {
    const bus = newBus()
    const item = bus.create({ type: 'run_command', tool: 'run_command', detail: 'systemctl restart nginx', risk: 'high' })
    assert.equal(await bus.waitForDecision(item.id), 'expired')
    assert.equal(bus.get(item.id)?.status, 'expired')
})

test('denyAllOf deniega solo lo pendiente de esa sesión y desbloquea a quien esperaba', async () => {
    const bus = newBus()
    const mine = bus.create({ type: 'connect_server', sessionId: 'a', tool: 'connect_server', detail: 'x', risk: 'medium' })
    const done = bus.createApproved({ type: 'read_file', sessionId: 'a', tool: 'read_file', detail: '/tmp/x', risk: 'low' })
    const theirs = bus.create({ type: 'run_command', sessionId: 'b', tool: 'run_command', detail: 'ls', risk: 'low' })
    const waiting = bus.waitForDecision(mine.id)

    bus.denyAllOf('a')
    assert.equal(await waiting, 'denied')
    assert.equal(bus.get(done.id)?.status, 'approved')
    assert.equal(bus.get(theirs.id)?.status, 'pending')
})

test('resolve guarda el motivo de una denegación, recortado, y denyReasonNote lo prepara para la IA', () => {
    const bus = newBus()
    const item = bus.create({ type: 'run_command', tool: 'run_command', detail: 'rm -rf /tmp/x', risk: 'medium' })
    bus.resolve(item.id, 'denied', '  usa la carpeta del proyecto  ')
    assert.equal(bus.get(item.id)?.denyReason, 'usa la carpeta del proyecto')
    assert.equal(bus.denyReasonNote(item.id), ' Motivo del operador: «usa la carpeta del proyecto»')
})

test('resolve ignora un motivo vacío o el de una aprobación', () => {
    const bus = newBus()
    const denied = bus.create({ type: 'run_command', tool: 'run_command', detail: 'ls', risk: 'low' })
    const approved = bus.create({ type: 'run_command', tool: 'run_command', detail: 'pwd', risk: 'low' })
    bus.resolve(denied.id, 'denied', '   ')
    bus.resolve(approved.id, 'approved', 'no debería guardarse')
    assert.equal(bus.get(denied.id)?.denyReason, undefined)
    assert.equal(bus.get(approved.id)?.denyReason, undefined)
    assert.equal(bus.denyReasonNote(denied.id), '')
})
