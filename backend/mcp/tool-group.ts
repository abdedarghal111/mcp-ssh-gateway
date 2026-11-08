/**
 * @file Base de los grupos de tools MCP: sus dependencias y las comprobaciones que comparten.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { ApprovalBus } from '../approval-bus.ts'
import type { AuditLog } from '../audit-log.ts'
import type { Config } from '../config.ts'
import type { DiffEngine } from '../diff-engine.ts'
import type { HostCache } from '../host-cache.ts'
import type { Session, SessionManager } from '../session-manager.ts'
import type { SshClient } from '../ssh/ssh-client.ts'
import type { SshClientRegistry } from '../ssh/ssh-client-registry.ts'
import type { HumanApproval } from './human-approval.ts'

/** Lo que necesitan los tools para trabajar. */
export interface ToolDeps {
    config: Config
    approvals: ApprovalBus
    humanApproval: HumanApproval
    sessions: SessionManager
    sshClients: SshClientRegistry
    hostCache: HostCache
    diffs: DiffEngine
    audit: AuditLog
}

/**
 * Grupo de tools relacionados. Un error lanzado dentro de un tool llega a la IA como resultado de
 * error con su mensaje, igual que `ToolGroup.error()`.
 */
export abstract class ToolGroup {
    protected readonly deps: ToolDeps

    constructor(deps: ToolDeps) {
        this.deps = deps
    }

    /** Registra los tools del grupo en el servidor MCP. */
    abstract register(server: McpServer): void

    /** Resultado correcto con un texto. */
    protected static text(text: string): CallToolResult {
        return { content: [{ type: 'text', text }] }
    }

    /** Resultado de error con un texto. */
    protected static error(text: string): CallToolResult {
        return { content: [{ type: 'text', text }], isError: true }
    }

    /** Valida el token y descuenta una llamada de la sesión. */
    protected requireSession(token: string | undefined): Session {
        return this.deps.sessions.requireValid(token)
    }

    /**
     * Conexión de la sesión, que debe haber entrado en el servidor con `connect_server`. Solo ese
     * tool crea conexiones: así conectar es un paso explícito y nunca ocurre de forma implícita.
     */
    protected requireConnectedClient(session: Session): SshClient {
        const client = this.deps.sshClients.get(session.id)
        if (!client?.connected) {
            throw new Error('No estás conectado al servidor todavía. Llama a connect_server primero.')
        }
        return client
    }

    /**
     * Conexión actual de la sesión, que se vuelve a pedir tras esperar una aprobación porque
     * mientras tanto ha podido cambiar.
     */
    protected currentClient(session: Session): SshClient {
        const client = this.deps.sshClients.get(session.id)
        if (!client) {
            throw new Error('No hay conexión SSH abierta para esta sesión. Llama a connect_server primero.')
        }
        return client
    }
}
