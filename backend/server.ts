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
import { HumanApproval } from './mcp/human-approval.ts'
import { McpServerFactory } from './mcp/mcp-server-factory.ts'
import { ApprovalRoutes } from './routes/approvals.ts'
import { HostAuthRoutes } from './routes/host-auth.ts'
import { SessionRoutes } from './routes/sessions.ts'
import { SessionManager } from './session-manager.ts'
import { HostKeyVerifier } from './ssh/host-key-verifier.ts'
import { SshClientRegistry } from './ssh/ssh-client-registry.ts'
import { SshKeyInstaller } from './ssh/ssh-key-installer.ts'
import { McpHttpTransport } from './transports/mcp-http.ts'
import { StdioTransport } from './transports/stdio.ts'
import { WsServer } from './transports/ws-server.ts'

const rootDir = path.resolve(import.meta.dirname, '..')
// `data/` guarda el estado que genera el propio gateway: la caché de servidores y las claves.
const dataDir = path.join(rootDir, 'data')

const config = Config.fromEnv()
const approvals = new ApprovalBus(config.approvalTimeoutMs)
const sessions = new SessionManager(config)
const hostCache = new HostCache(path.join(dataDir, 'hosts-cache.json'))
const hostAuth = new HostAuth(approvals, config.approvalTimeoutMs)
const hostKeys = new HostKeyVerifier(hostCache)
const keyInstaller = new SshKeyInstaller(approvals, hostCache, path.join(dataDir, 'generated_keys'), hostKeys)
const sshClients = new SshClientRegistry(sessions, hostAuth, keyInstaller, hostKeys)
const diffs = new DiffEngine()
const originGuard = new OriginGuard(config.host)
const mcpFactory = new McpServerFactory({
    config,
    approvals,
    humanApproval: new HumanApproval(approvals, sessions, config.approvalTimeoutMs),
    sessions,
    sshClients,
    hostCache,
    diffs,
    audit: new AuditLog(path.resolve(rootDir, config.auditDbPath)),
})

// Una sesión cerrada no deja nada que se pueda aprobar ni aplicar después.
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
    app.use(new ApprovalRoutes(approvals, sessions, sshClients).router())
    app.use(new HostAuthRoutes(hostAuth).router())
    app.use(new SessionRoutes(sessions, sshClients).router())
    new McpHttpTransport(mcpFactory).mount(app)
    FrontendStatic.mount(app, path.join(rootDir, 'frontend', 'dist'))

    const httpServer = app.listen(config.port, config.host, () => {
        console.error(`mcp-gateway: backend escuchando en http://${config.host}:${config.port}`)
    })
    new WsServer(approvals, sessions, sshClients, originGuard).attach(httpServer)
} catch (err) {
    console.error('mcp-gateway: error fatal al iniciar', err)
    process.exit(1)
}
