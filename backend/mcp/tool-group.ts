/**
 * @file Base de los grupos de tools MCP: sus dependencias y las comprobaciones que comparten.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ApprovalBus } from '../approval-bus.ts'
import type { AuditLog } from '../audit-log.ts'
import type { Config } from '../config.ts'
import type { DiffEngine } from '../diff-engine.ts'
import type { HostCache } from '../host-cache.ts'
import type { Session } from '../session.ts'
import type { SessionManager } from '../session-manager.ts'
import type { ServerConnection } from '../ssh/server-connection.ts'
import type { GatedAction } from './gated-action.ts'

/** Lo que necesitan los tools para trabajar. */
export interface ToolDeps {
    config: Config
    approvals: ApprovalBus
    gate: GatedAction
    sessions: SessionManager
    hostCache: HostCache
    diffs: DiffEngine
    audit: AuditLog
}

/**
 * Grupo de tools relacionados. Un error lanzado dentro de un tool llega a la IA como resultado de
 * error con su mensaje, igual que `ToolResult.error()`.
 */
export abstract class ToolGroup {
    protected readonly deps: ToolDeps

    constructor(deps: ToolDeps) {
        this.deps = deps
    }

    /** Registra los tools del grupo en el servidor MCP. */
    abstract register(server: McpServer): void

    /** Valida el token y descuenta una llamada de la sesión. */
    protected requireSession(token: string | undefined): Session {
        return this.deps.sessions.requireValid(token)
    }

    /**
     * Conexión de la sesión, que debe haber entrado en el servidor con `connect_server`. Solo ese
     * tool crea conexiones: así conectar es un paso explícito y nunca ocurre de forma implícita.
     */
    protected static requireConnection(session: Session): ServerConnection {
        const connection = session.connection
        if (!connection?.connected) {
            throw new Error('No estás conectado al servidor todavía. Llama a connect_server primero.')
        }
        return connection
    }

    /**
     * Conexión actual de la sesión, que se vuelve a pedir tras esperar una aprobación porque
     * mientras tanto ha podido cambiar.
     */
    protected static currentConnection(session: Session): ServerConnection {
        const connection = session.connection
        if (!connection) {
            throw new Error('No hay conexión SSH abierta para esta sesión. Llama a connect_server primero.')
        }
        return connection
    }
}
