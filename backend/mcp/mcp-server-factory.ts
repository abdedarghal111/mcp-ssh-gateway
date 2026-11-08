/**
 * @file Fábrica de servidores MCP con todos los tools del gateway.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CommandTools } from './command-tools.ts'
import { FileTools } from './file-tools.ts'
import { ServerTools } from './server-tools.ts'
import { SessionTools } from './session-tools.ts'
import type { ToolDeps, ToolGroup } from './tool-group.ts'

/**
 * Crea un servidor MCP por transporte (stdio y cada sesión HTTP). Todos comparten las mismas
 * dependencias, así que ven las mismas sesiones y los mismos pendientes.
 */
export class McpServerFactory {
    readonly #groups: ToolGroup[]

    constructor(deps: ToolDeps) {
        this.#groups = [new SessionTools(deps), new ServerTools(deps), new CommandTools(deps), new FileTools(deps)]
    }

    create(): McpServer {
        const server = new McpServer({ name: 'mcp-gateway', version: '0.1.0' })
        for (const group of this.#groups) {
            group.register(server)
        }
        return server
    }
}
