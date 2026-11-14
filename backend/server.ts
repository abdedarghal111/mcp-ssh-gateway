/**
 * @file Arranque del gateway: crea las piezas, las conecta entre sí y abre los transportes.
 */

import path from 'node:path'
import process from 'node:process'
import express from 'express'
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js'
import { ApprovalBus } from './approval-bus.ts'
import { AuditLog } from './audit-log.ts'
import { Config } from './config.ts'
import { DiffEngine } from './diff-engine.ts'
import { HostAuth } from './host-auth.ts'
import { HostCache } from './host-cache.ts'
import { FrontendStatic } from './lib/frontend-static.ts'
import { OriginGuard } from './lib/origin-guard.ts'
import { GatedAction } from './mcp/gated-action.ts'
import { HumanApproval } from './mcp/human-approval.ts'
import { McpServerFactory } from './mcp/mcp-server-factory.ts'
import { ApprovalRoutes } from './routes/approvals.ts'
import { HostAuthRoutes } from './routes/host-auth.ts'
import { SessionRoutes } from './routes/sessions.ts'
import { SessionManager } from './session-manager.ts'
import { ServerConnection } from './ssh/server-connection.ts'
import { SshKeyInstaller } from './ssh/ssh-key-installer.ts'
import { McpHttpTransport } from './transports/mcp-http.ts'
import { StdioTransport } from './transports/stdio.ts'
import { WsServer } from './transports/ws-server.ts'

const rootDir = path.resolve(import.meta.dirname, '..')
// `data/` guarda el estado que genera el propio gateway: la caché de servidores y las claves.
const dataDir = path.join(rootDir, 'data')

const config = Config.fromEnv()
const approvals = new ApprovalBus(config.approvalTimeoutMs)
const hostCache = new HostCache(path.join(dataDir, 'hosts-cache.json'))
const hostAuth = new HostAuth(approvals)
const keyInstaller = new SshKeyInstaller(approvals, path.join(dataDir, 'generated_keys'))
const sessions = new SessionManager(config, (sessionId, host) => new ServerConnection(sessionId, host, hostAuth, keyInstaller))
const diffs = new DiffEngine()
const audit = new AuditLog(path.resolve(rootDir, config.auditDbPath))
const originGuard = new OriginGuard(config.host)
const mcpFactory = new McpServerFactory({
    config,
    approvals,
    gate: new GatedAction(approvals, new HumanApproval(config.approvalTimeoutMs), audit),
    sessions,
    hostCache,
    diffs,
    audit,
})

// Una sesión cerrada (que ya ha cerrado su conexión) no deja nada que se pueda aprobar ni aplicar después.
sessions.on('session:closed', (session) => {
    approvals.denyAllOf(session.id)
    diffs.clearSession(session.id)
})

try {
    await new StdioTransport(mcpFactory).start()

    const app = createMcpExpressApp({ host: config.host })
    app.use(originGuard.middleware())
    app.use(express.json())
    app.get('/health', (_req, res) => {
        res.json({ status: 'ok', service: 'mcp-gateway' })
    })
    app.use(new ApprovalRoutes(approvals, sessions).router())
    app.use(new HostAuthRoutes(hostAuth).router())
    app.use(new SessionRoutes(sessions).router())
    new McpHttpTransport(mcpFactory).mount(app)
    FrontendStatic.mount(app, path.join(rootDir, 'frontend', 'dist'))

    const httpServer = app.listen(config.port, config.host, () => {
        console.error(`mcp-gateway: backend escuchando en http://${config.host}:${config.port}`)
    })
    new WsServer(approvals, sessions, originGuard).attach(httpServer)
} catch (err) {
    console.error('mcp-gateway: error fatal al iniciar', err)
    process.exit(1)
}
