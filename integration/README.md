# Integración con clientes MCP

Esta carpeta tiene lo necesario para que un agente de IA (Claude Code, Claude
Desktop o cualquier cliente MCP) se conecte a `mcp-gateway` y sepa cómo
comportarse una vez conectado.

- `mcp-config.example.json`: cómo registrar el servidor.
- `SKILL.md`: cómo tiene que operar el agente una vez conectado (el orden de
  los tools, cómo escribir comandos que se entiendan y qué hacer cuando se
  los deniegas con un motivo).

Antes de usarlo, lee el apartado [Seguridad](../README.md#seguridad) del
README principal.

## 1. Registrar el servidor

El gateway ya funciona como servidor MCP con dos transportes a la vez
(no hace falta elegir uno al montar el proyecto: los dos están activos).

### Opción A: HTTP (recomendada si el gateway ya está en marcha)

Copia `mcp-config.example.json` como `.mcp.json` en la raíz del proyecto
donde vive tu agente (o pega el bloque `mcp-gateway` dentro de tu
`.mcp.json` si ya tienes otros servidores):

```json
{
  "mcpServers": {
    "mcp-gateway": {
      "type": "http",
      "url": "http://localhost:4000/mcp"
    }
  }
}
```

Cambia el puerto si tu `PORT` no es el 4000 (ver `backend/.env.example`).
Esto supone que el backend ya está en marcha (`pnpm run dev` o `pnpm start`);
si no lo está, el agente no podrá conectarse.

### Opción B: stdio (el agente arranca el proceso él mismo)

```json
{
  "mcpServers": {
    "mcp-gateway": {
      "command": "node",
      "args": ["backend/server.ts"],
      "cwd": "/ruta/absoluta/a/este/proyecto"
    }
  }
}
```

Con esta opción el agente lanza su propia copia del backend (que además
levanta el panel web y el WebSocket en el puerto configurado). No hace
falta tenerlo en marcha de antemano, pero **el operador humano sigue
necesitando el panel abierto en el navegador** para aprobar o denegar lo
que la IA pida. Sin nadie mirando el panel, cualquier tool que necesite
aprobación se quedará esperando hasta caducar.

## 2. Que el agente conozca las normas de uso

Al conectarse, el agente ya recibe las normas básicas. `SKILL.md` las reúne
en una skill. Para Claude Code, lo más directo es copiarlo en
`.claude/skills/mcp-gateway/SKILL.md` de tu proyecto (o del agente que lo
vaya a usar) para que se cargue como skill invocable. También sirve como
referencia para instruir a cualquier otro agente (pegarlo en el prompt de
sistema, adjuntarlo como contexto, etc.): el contenido no depende de
ningún formato propietario.
