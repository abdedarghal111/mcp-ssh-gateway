/**
 * @file Transporte MCP por la entrada y la salida estándar, para los clientes que lanzan el gateway como proceso.
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { McpServerFactory } from '../mcp/mcp-server-factory.ts'

/** Conecta un servidor MCP a stdio. */
export class StdioTransport {
    readonly #factory: McpServerFactory

    constructor(factory: McpServerFactory) {
        this.#factory = factory
    }

    async start(): Promise<void> {
        await this.#factory.create().connect(new StdioServerTransport())
        // Los mensajes del gateway van a stderr: stdout es el canal del protocolo.
        console.error('mcp-gateway: transporte stdio conectado')
    }
}
