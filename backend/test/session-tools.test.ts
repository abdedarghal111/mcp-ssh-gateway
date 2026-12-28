/**
 * @file Tests de las sesiones vistas desde la IA: verlas no da acceso, y entrar en una o cerrar la de la
 * persona pasa por su aprobación.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ApprovalBus } from '../approval-bus.ts'
import { Config } from '../config.ts'
import { DiffEngine } from '../diff-engine.ts'
import { HostCache } from '../host-cache.ts'
import { GatedAction } from '../mcp/gated-action.ts'
import { HumanApproval } from '../mcp/human-approval.ts'
import { McpServerFactory } from '../mcp/mcp-server-factory.ts'
import { SessionManager } from '../session-manager.ts'
import type { ServerConnection } from '../ssh/server-connection.ts'

/** Conexión de las pruebas que no necesitan ninguna. */
function noConnection(): ServerConnection {
    throw new Error('esta prueba no abre conexiones')
}

/** Gateway nuevo con un cliente MCP conectado en memoria; la conexión SSH, si hace falta, es simulada. */
async function setup(openConnection: () => ServerConnection = noConnection) {
    const config = new Config()
    const approvals = new ApprovalBus(1000)
    const sessions = new SessionManager(config, openConnection)
    const factory = new McpServerFactory({
        config,
        approvals,
        gate: new GatedAction(approvals, new HumanApproval(1000)),
        sessions,
        hostCache: new HostCache(''),
        diffs: new DiffEngine(),
    })
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
    await factory.create().connect(serverSide)
    const client = new Client({ name: 'test', version: '0' })
    await client.connect(clientSide)

    /** Llama a un tool y devuelve su texto y si es un error. */
    async function call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> {
        const result = await client.callTool({ name, arguments: args })
        const [content] = result.content as { text: string }[]
        return { text: content.text, isError: result.isError === true }
    }
    return { approvals, sessions, call }
}

test('list_sessions muestra solo las abiertas y sin su token', async () => {
    const { sessions, call } = await setup()
    const open = sessions.create('abierta')
    sessions.create('cerrada').close('closed_by_operator')

    const { text } = await call('list_sessions')
    assert.deepEqual(JSON.parse(text), [{ session_id: open.id, reason: 'abierta', server: '', connected: false }])
    assert.equal(text.includes(open.token), false)
})

test('join_session entrega el token si la persona lo aprueba, y no lo enseña en el panel', async () => {
    const { approvals, sessions, call } = await setup()
    const session = sessions.create('abierta')
    approvals.on('pending:new', (action) => action.approve())

    const { text } = await call('join_session', { session_id: session.id, reason: 'mirar los logs' })
    assert.equal(JSON.parse(text).session_token, session.token)
    assert.equal(JSON.stringify(approvals.list()).includes(session.token), false)
})

test('join_session no entrega el token si se deniega', async () => {
    const { approvals, sessions, call } = await setup()
    const session = sessions.create('abierta')
    approvals.on('pending:new', (action) => action.deny('esa no'))

    const { text, isError } = await call('join_session', { session_id: session.id, reason: 'mirar los logs' })
    assert.equal(isError, true)
    assert.match(text, /esa no/)
    assert.equal(text.includes(session.token), false)
})

test('close_session no cierra la sesión del operador si la deniega, y sí si la aprueba', async () => {
    const { approvals, sessions, call } = await setup()
    const session = sessions.create('abierta por el operador')
    session.claimForOperator()

    approvals.once('pending:new', (action) => action.deny())
    assert.equal((await call('close_session', { token: session.token })).isError, true)
    assert.equal(session.isActive, true)

    approvals.once('pending:new', (action) => action.approve())
    assert.equal((await call('close_session', { token: session.token })).isError, false)
    assert.equal(session.isActive, false)
})

test('close_session cierra sin preguntar la sesión que abrió la IA', async () => {
    const { approvals, sessions, call } = await setup()
    const session = sessions.create('abierta por la IA')

    assert.equal((await call('close_session', { token: session.token })).isError, false)
    assert.equal(session.isActive, false)
    assert.equal(approvals.list()[0].status, 'approved')
})

test('disconnect_server no corta la conexión del operador si la deniega', async () => {
    let disconnected = false
    const { approvals, sessions, call } = await setup(() => ({
        connected: true,
        disconnect: () => {
            disconnected = true
        },
    }) as unknown as ServerConnection)
    const session = sessions.create('abierta por el operador')
    session.claimForOperator()
    session.connectionTo({} as never)

    approvals.once('pending:new', (action) => action.deny())
    assert.equal((await call('disconnect_server', { token: session.token })).isError, true)
    assert.equal(disconnected, false)

    approvals.once('pending:new', (action) => action.approve())
    assert.equal((await call('disconnect_server', { token: session.token })).isError, false)
    assert.equal(disconnected, true)
})

test('join_session rechaza una sesión cerrada sin molestar a la persona', async () => {
    const { approvals, sessions, call } = await setup()
    const session = sessions.create('cerrada')
    session.close('closed_by_operator')

    assert.equal((await call('join_session', { session_id: session.id, reason: 'x' })).isError, true)
    assert.equal(approvals.list().length, 0)
})
