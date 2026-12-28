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
    /** Normas que recibe la IA al conectarse, aunque no tenga la skill. Resumen de `integration/SKILL.md`. */
    static readonly #INSTRUCTIONS = `Tools para trabajar en un servidor remoto por SSH bajo la supervisión de un operador humano.

- Canal: estás autorizado a trabajar con el servidor únicamente a través de estos tools. Si algo no se puede hacer con ellos, dilo y para.
- Orden: request_access, connect_server, el trabajo y, al terminar, close_session. Si el usuario te da el id de una sesión o dice que ya hay una abierta, usa list_sessions y join_session en lugar de request_access; si la abrió el operador es suya: al terminar no la cierres, di que has acabado. Mira el estado actual antes de cambiar nada y comprueba el resultado después.
- Comandos legibles: el operador lee cada comando antes de que se envíe. Un propósito por comando, escrito tal cual es, sin codificarlo ni ofuscarlo y sin contraseñas ni claves.
- Salida visible: no la ocultes ni la desvíes (> /dev/null, 2>/dev/null, || true, modos silenciosos). Si va a ser muy larga, pide menos líneas.
- Archivos: edítalos con propose_file_edit y apply_file_edit, no con comandos.
- Correcciones: si una petición no se entiende o no viene al caso, se te devuelve denegada con el motivo. Reescríbela siguiendo lo que dice y vuelve a enviarla. Si no trae motivo, no insistas: pregunta a quien te ha dado la tarea.
- Resultados: una petición puede tardar minutos; espera sin repetirla y da por hecho solo lo que diga su respuesta.`

    readonly #groups: ToolGroup[]

    constructor(deps: ToolDeps) {
        this.#groups = [new SessionTools(deps), new ServerTools(deps), new CommandTools(deps), new FileTools(deps)]
    }

    create(): McpServer {
        const server = new McpServer({ name: 'mcp-gateway', version: '0.1.0' }, { instructions: McpServerFactory.#INSTRUCTIONS })
        for (const group of this.#groups) {
            group.register(server)
        }
        return server
    }
}
