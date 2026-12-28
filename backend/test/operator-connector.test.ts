/**
 * @file Tests de `OperatorConnector`: la conexión que inicia la persona deja su resultado en el panel.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ApprovalBus } from '../approval-bus.ts'
import { HostCache } from '../host-cache.ts'
import { OperatorConnector } from '../operator-connector.ts'
import { SessionManager } from '../session-manager.ts'
import type { ServerConnection } from '../ssh/server-connection.ts'

const ADDRESS = { host: 'servidor', port: 47213, username: 'user' }

/** Piezas nuevas con una conexión simulada que hace lo que indique `connect`. */
function setup(connect: () => Promise<void>) {
    const approvals = new ApprovalBus(50)
    const sessions = new SessionManager(
        { sessionTimeoutMs: 60_000, sessionMaxCalls: 50, sessionInactivityMs: 60_000 },
        (_sessionId, host) => ({ hostName: host.label, connect }) as unknown as ServerConnection,
    )
    return { approvals, session: sessions.create('abierta por el operador'), connector: new OperatorConnector(approvals, new HostCache('')) }
}

test('conectar guarda el servidor en la sesión y no pide aprobación', async () => {
    const { approvals, session, connector } = setup(() => Promise.resolve())
    await connector.connect(session, ADDRESS)

    assert.equal(session.host, 'user@servidor:47213')
    const [action] = approvals.list()
    assert.equal(action.status, 'approved')
    assert.equal(action.sessionId, session.id)
    assert.match(action.outcome?.output ?? '', /user@servidor:47213/)
})

test('si falla, no rechaza: el error queda en el panel y la sesión sigue abierta', async () => {
    const { approvals, session, connector } = setup(() => Promise.reject(new Error('contraseña rechazada')))
    await connector.connect(session, ADDRESS)

    assert.equal(approvals.list()[0].outcome?.error, 'contraseña rechazada')
    assert.equal(session.host, '')
    assert.equal(session.isActive, true)
})
