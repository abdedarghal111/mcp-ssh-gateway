/**
 * @file Resultados que devuelven los tools MCP a la IA.
 */

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'

/** Construye los resultados de los tools. */
export class ToolResult {
    /** Resultado correcto con un texto. */
    static text(text: string): CallToolResult {
        return { content: [{ type: 'text', text }] }
    }

    /** Resultado de error con un texto. */
    static error(text: string): CallToolResult {
        return { content: [{ type: 'text', text }], isError: true }
    }
}
