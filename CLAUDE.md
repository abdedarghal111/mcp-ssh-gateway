# mcp-gateway

Intermediario con aprobación humana entre un agente de IA (cliente MCP) y un servidor remoto por SSH: la IA pide, una persona aprueba desde el panel web y solo entonces el gateway lo ejecuta.

- Node 22 ejecuta el TypeScript directamente, sin compilar. Un solo `package.json` en la raíz, con pnpm.
- Backend: Express 5, el SDK de MCP, `ws` y `ssh2`.
- Frontend: Svelte 5 (runes) + TypeScript + Bootstrap 5 + Tailwind 4 + Font Awesome + xterm, con Vite.
- El recorrido de cada acción:
  1. La IA llama a un tool MCP (`mcp/`), por stdio o por HTTP en `/mcp`.
  2. El tool clasifica el riesgo (`RiskClassifier`) y pasa por `GatedAction`, que crea la `PendingAction` en `ApprovalBus` (que la emite como evento).
  3. El panel la recibe por WebSocket en `/ws` y la persona la resuelve por REST en `/api`.
  4. Si se aprueba, la `ServerConnection` de la sesión la ejecuta y el resultado vuelve a la acción y a la IA.
- Todo vive en memoria y se pierde al apagar: en disco solo se guardan las claves SSH generadas (`data/generated_keys/`) y las direcciones que guarda la persona (`data/servers.json`). Ningún tool MCP las enseña.
- Mapa de `backend/`:
  - `server.ts`: la raíz de composición, que crea las instancias, las conecta y arranca los transportes, las rutas y el frontend.
  - `mcp/`: `McpServerFactory` y los tools que ve la IA, agrupados en clases que heredan de `ToolGroup` (`SessionTools`, `ServerTools`, `CommandTools`, `FileTools`); `GatedAction` (aprobar, ejecutar y resultado), `HumanApproval` (espera con progreso) y `ToolResult`.
  - `pending-action.ts`: `PendingAction`, una acción con su decisión, su espera, el motivo de la denegación y su resultado; `approval-bus.ts`: `ApprovalBus`, que las reúne y reenvía sus cambios.
  - `session.ts`: `Session`, una sesión de acceso con su token, sus límites, sus comandos aprobados «siempre» y su conexión; `session-manager.ts`: `SessionManager`, que las reúne y vigila su caducidad.
  - `ssh/`: `ServerConnection` (la fachada de una conexión), hecha de `SshLink` (enlace autenticado), `Terminal` (PTY compartido, con `TerminalHistory` y `SudoWatcher`), `CommandRunner` (cola y marcadores, con `ShellCommand`) y `RemoteFiles` (SFTP); además `KnownHost` (servidor en uso, el fichero de su clave y su huella: se confía en la primera desde el arranque), `SshKeyInstaller` y `RunningTask`.
  - `host-auth.ts`, `host-cache.ts`: contraseñas pedidas al operador y servidores usados desde el arranque.
  - `operator-connector.ts`: `OperatorConnector`, la conexión que inicia la persona desde el panel; la IA entra después en esa sesión con `join_session`.
  - `saved-servers.ts`, `ssh/key-store.ts`: `SavedServers` y `KeyStore`, los servidores guardados y las claves que la persona ve y borra desde el panel.
  - `risk-classifier.ts`, `diff-engine.ts`, `config.ts`: riesgo, ediciones y configuración.
  - `transports/`: stdio, MCP por HTTP y WebSocket; `routes/`: la API REST del panel; `lib/`: utilidades, como `OriginGuard`, que rechaza las peticiones de otras webs.
  - `test/`: los tests de `node --test`; `test/integration/`, los que van contra el servidor SSH de Docker de `test-server/`.
- Mapa de `frontend/src/`:
  - `main.ts` carga `app.css` y monta `App.svelte`, que crea el `GatewayStore` y monta las vistas.
  - `lib/`: las vistas (`SessionsListView`, `SessionDetailView`, `ServersView`), las piezas y las clases de apoyo (`GatewayStore`, `TerminalFeed` (la terminal de cada sesión), `XtermView`, `GatewaySocket`, `GatewayApi`, `Notifier`, `PendingState`, `SessionState` y los tipos de `types.ts`).
- `integration/` es lo que se entrega a los clientes MCP: cómo registrar el servidor y la skill que sigue el agente al operar. No es para trabajar en este repositorio.
- `pnpm run dev` arranca el backend y el frontend; `pnpm run check:backend` y `pnpm run check:frontend` comprueban los tipos; `pnpm test` pasa los tests y `pnpm run test:integration`, los de integración (necesita Docker).
- Interfaz en español de España.
- La seguridad manda:
  - Ninguna acción con efecto se ejecuta sin aprobación humana, y lo bloqueado no se ejecuta nunca.
  - Las contraseñas no llegan a la IA, no se guardan en un pendiente, no se escriben en disco y no se registran en logs.
- Prioridad absoluta a la sencillez y al mantenimiento cero: usa solo las dependencias que ya tiene el proyecto.
- Revisa los cambios razonando sobre el código; prueba en la app solo cuando te lo pida.
- Las decisiones que son mías, pregúntamelas; las demás, toma la más simple y dímelo.
- Los archivos se modifican solo con las herramientas de edición (Edit y Write), para que yo vea cada cambio.
- Para la interfaz, usa la skill `diseno-terminal`; para los diagramas UML, `mermaid`.

## Reglas del código

- Código sencillo y mantenible: lo mínimo que resuelva el problema.
- Todo `if`, `else`, `for` y `while` lleva llaves.
- Indentación de 4 espacios, comillas simples y sin punto y coma.
- Las importaciones relativas llevan la extensión (`.ts`, `.svelte.ts`, `.svelte`).
- Orientado a objetos: una clase por responsabilidad, que recibe sus colaboradores por el constructor. Sin estado global en los módulos; `server.ts` crea las instancias y las conecta.
- Comentarios en español, formales y cortos, con el estándar de documentación del lenguaje. Cada archivo empieza con uno que dice su función.
- Dónde va cada cosa:
  - Tool nuevo para la IA: en la clase de `mcp/` que le corresponda, pasando por `GatedAction` (con `approval` si tiene efecto).
  - Tipo de pendiente nuevo: en `PendingType` de `backend/pending-action.ts` y de `frontend/src/lib/types.ts`, con sus etiquetas en el frontend (`LogEntry.svelte` y `GatewayStore`) y en `PendingState` si ejecuta algo.
  - Ruta REST nueva: en su clase de `routes/`, montada en `server.ts`.
  - Evento en tiempo real nuevo: emitido en `transports/ws-server.ts` y atendido en `GatewayStore`.
  - Ajuste nuevo: en `config.ts`, leído de una variable de entorno y documentado en `backend/.env.example`.
  - Lógica de un objeto: método de su clase. Lógica sin objeto: método estático, no una función suelta.
  - Lógica sin efectos que se pueda probar sola: en su clase, con su test en `backend/test/`, que crea instancias nuevas en cada prueba.

## Interfaz

- `App.svelte` crea el estado del panel (una clase con runes en un `.svelte.ts`) y monta las vistas de `lib/`, que reciben el estado y las acciones por props.
- Bootstrap pone los componentes (`btn`, `badge`, `form-control`, `form-check`…); Tailwind, con el prefijo `tw:`, la maquetación, el espaciado y la tipografía (p. ej. `tw:flex tw:gap-2 tw:text-gw-text-dim`). No se usan las utilidades de Bootstrap (`d-flex`, `mb-3`, `small`…) ni `style="..."` con colores.
- `src/app.css` guarda solo lo global de la aplicación: el orden de las capas (Bootstrap por debajo, las clases `gw-*` encima y las utilidades de Tailwind arriba del todo), el tema (las variables `--gw-*`, las de Bootstrap que lo adaptan y los colores `gw-*` de Tailwind), los estilos por defecto de toda la app y las clases `gw-*` que comparten muchas piezas (p. ej. `gw-panel`, `gw-log`, `badge-risk-*`).
- El estilo fijo y largo de una pieza que solo usa un componente va en su bloque `<style>`, como una clase propia que use las variables del tema. Los colores salen siempre de las variables `--gw-*`, nunca de valores sueltos en los componentes.
- Lo que cambia (clases condicionales, tamaños por prop y colores calculados) se queda en el marcado.
- Lo que es igual para todas las instancias de un componente (constantes, tablas de etiquetas, funciones que no usan sus props ni su estado, o algo que debe existir una sola vez) va en su `<script lang="ts" module>`.

## Commits

- Cada commit es atómico, en inglés, sigue Conventional Commits (con ámbito cuando el cambio es específico) y es una sola línea, lo más corta posible. El mensaje es únicamente esa línea.
- Cuando te pida commits:
  1. Prepara una hoja de ruta con cada commit: su mensaje y un resumen breve de lo que hace y de los archivos que toca.
  2. Pasa a staging el primer commit y pregúntame si quiero cambios o lo confirmo.
  3. Cuando te diga que lo confirme, haz ese commit, pasa a staging el siguiente y vuelve a preguntarme.
  4. Repite hasta terminar la hoja de ruta.
- El staging se prepara siempre con comandos de git y sin tocar los archivos de trabajo: los archivos enteros con `git add`, y las líneas sueltas con un parche aplicado al índice (`git apply --cached`).
