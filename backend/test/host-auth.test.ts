/**
 * @file Tests de `HostAuth`: la petición de contraseña por el panel y sus tres salidas.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ApprovalBus } from '../approval-bus.ts'
import { HostAuth } from '../host-auth.ts'
import { KnownHost } from '../ssh/known-host.ts'

const fakeHost = new KnownHost({ host: 'example.invalid', port: 22, username: 'tester', privateKeyPath: '' })

/** Bus y `HostAuth` nuevos con una espera corta. */
function setup(): { approvals: ApprovalBus; hostAuth: HostAuth } {
    const approvals = new ApprovalBus(50)
    return { approvals, hostAuth: new HostAuth(approvals) }
}

test('requestConnection crea una acción ssh_connect visible', async () => {
    const { approvals, hostAuth } = setup()
    const promise = hostAuth.requestConnection('sess-1', fakeHost, 'No hay ninguna clave configurada.')
    const action = approvals.list().find((p) => p.host === 'tester@example.invalid:22' && p.status === 'pending')
    assert.ok(action, 'debería aparecer una acción ssh_connect')
    assert.equal(action.tool, 'ssh_connect')
    assert.equal(action.sessionId, 'sess-1')
    assert.match(action.detail, /No hay ninguna clave configurada/, 'el detalle técnico real debe estar en el mensaje')

    hostAuth.submitPassword(action.id, { password: 'mi-contraseña', saveKey: false })
    assert.deepEqual(await promise, { method: 'password', password: 'mi-contraseña', saveKey: false })

    // El panel tiene que ver algo más que «aprobado», y la contraseña no viaja con la acción.
    assert.ok(action.outcome?.output, 'debería quedar un resultado visible, no solo el estado')
    assert.doesNotMatch(JSON.stringify(action), /mi-contraseña/)
})

test('submitPassword devuelve false si el id no existe o ya se resolvió', () => {
    assert.equal(setup().hostAuth.submitPassword('id-inventado', { password: 'x', saveKey: false }), false)
})

test('denegar con el botón genérico también desbloquea la espera', async () => {
    const { approvals, hostAuth } = setup()
    const promise = hostAuth.requestConnection('sess-1', fakeHost, 'No hay ninguna clave configurada.')
    const action = approvals.list().find((p) => p.status === 'pending')
    assert.ok(action)

    action.deny()
    assert.equal(await promise, 'denied')
})

test('aprobar sin el formulario no conecta: no hay contraseña', async () => {
    const { approvals, hostAuth } = setup()
    const promise = hostAuth.requestConnection('sess-1', fakeHost, 'No hay ninguna clave configurada.')
    approvals.list().find((p) => p.status === 'pending')?.approve()
    assert.equal(await promise, 'denied')
})

test('si nadie responde, caduca sola', async () => {
    const { hostAuth } = setup()
    assert.equal(await hostAuth.requestConnection('sess-1', fakeHost, 'No hay ninguna clave configurada.'), 'expired')
})
