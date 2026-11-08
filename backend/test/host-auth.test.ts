/**
 * @file Tests de `HostAuth`: la petición de contraseña por el panel y sus tres salidas.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ApprovalBus } from '../approval-bus.ts'
import { HostAuth } from '../host-auth.ts'

const fakeHost = { host: 'example.invalid', port: 22, username: 'tester', privateKeyPath: '', usePty: true }

/** Bus y `HostAuth` nuevos con una espera corta. */
function setup(): { approvals: ApprovalBus; hostAuth: HostAuth } {
    const approvals = new ApprovalBus(50)
    return { approvals, hostAuth: new HostAuth(approvals, 50) }
}

test('requestConnection crea un pendiente ssh_connect visible', async () => {
    const { approvals, hostAuth } = setup()
    const promise = hostAuth.requestConnection('sess-1', fakeHost, 'No hay ninguna clave configurada.')
    const item = approvals.list().find((p) => p.host === 'tester@example.invalid:22' && p.status === 'pending')
    assert.ok(item, 'debería aparecer un pendiente ssh_connect')
    assert.equal(item.tool, 'ssh_connect')
    assert.equal(item.sessionId, 'sess-1')
    assert.match(item.detail, /No hay ninguna clave configurada/, 'el detalle técnico real debe estar en el mensaje')

    hostAuth.submitPassword(item.id, 'mi-contraseña', false)
    assert.deepEqual(await promise, { method: 'password', password: 'mi-contraseña', saveKey: false })

    // El panel tiene que ver algo más que «aprobado».
    assert.ok(approvals.get(item.id)?.outcome?.output, 'debería quedar un resultado visible, no solo el estado')
})

test('submitPassword devuelve false si el id no existe o ya se resolvió', () => {
    assert.equal(setup().hostAuth.submitPassword('id-inventado', 'x', false), false)
})

test('denegar con el botón genérico también desbloquea la espera', async () => {
    const { approvals, hostAuth } = setup()
    const promise = hostAuth.requestConnection('sess-1', fakeHost, 'No hay ninguna clave configurada.')
    const item = approvals.list().find((p) => p.status === 'pending')
    assert.ok(item)

    approvals.resolve(item.id, 'denied')
    assert.equal(await promise, 'denied')
})

test('si nadie responde, caduca sola', async () => {
    const { hostAuth } = setup()
    assert.equal(await hostAuth.requestConnection('sess-1', fakeHost, 'No hay ninguna clave configurada.'), 'expired')
})
