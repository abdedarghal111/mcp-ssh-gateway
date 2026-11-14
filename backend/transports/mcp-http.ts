/**
 * @file Transporte MCP por HTTP en `/mcp`, con una sesión MCP por cliente.
 */

import { randomUUID } from 'node:crypto'
import type { Express, Request, Response } from 'express'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import type { McpServerFactory } from '../mcp/mcp-server-factory.ts'

/** Monta `/mcp` y guarda el transporte de cada sesión MCP abierta. */
export class McpHttpTransport {
    readonly #factory: McpServerFactory
    readonly #transports = new Map<string, StreamableHTTPServerTransport>()

    constructor(factory: McpServerFactory) {
        this.#factory = factory
    }

    mount(app: Express): void {
        app.post('/mcp', async (req, res) => {
            let transport = this.#find(req)
            if (!transport) {
                // Solo `initialize` abre sesión; cualquier otra petición sin sesión válida (p. ej. con el id de
                // antes de reiniciar) crearía un servidor que nadie guarda ni cierra.
                if (!isInitializeRequest(req.body)) {
                    res.status(400).json({ error: 'Sesión MCP no encontrada: inicializa de nuevo' })
                    return
                }
                transport = await this.#open()
            }
            await transport.handleRequest(req, res, req.body)
        })
        app.get('/mcp', (req, res) => this.#forward(req, res))
        app.delete('/mcp', (req, res) => this.#forward(req, res))
    }

    /** Abre una sesión MCP nueva con su propio servidor. */
    async #open(): Promise<StreamableHTTPServerTransport> {
        const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (id) => {
                this.#transports.set(id, transport)
            },
        })
        transport.onclose = () => {
            if (transport.sessionId) {
                this.#transports.delete(transport.sessionId)
            }
        }
        await this.#factory.create().connect(transport)
        return transport
    }

    async #forward(req: Request, res: Response): Promise<void> {
        const transport = this.#find(req)
        if (!transport) {
            res.status(400).json({ error: 'Sesión MCP no encontrada' })
            return
        }
        await transport.handleRequest(req, res)
    }

    #find(req: Request): StreamableHTTPServerTransport | undefined {
        const header = req.headers['mcp-session-id']
        const sessionId = Array.isArray(header) ? header[0] : header
        return sessionId ? this.#transports.get(sessionId) : undefined
    }
}
