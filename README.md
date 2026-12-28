# MCP SSH Gateway

<p align="center">
    <img src="./.github/images/logo.svg" alt="Una IA y un servidor en la nube conectados a través de una terminal con botones de aceptar y rechazar" width="400">
</p>

<p align="center">
    <a href="#qué-es-esto">Qué es esto</a> ·
    <a href="#funcionalidades">Funcionalidades</a> ·
    <a href="#seguridad">Seguridad</a> ·
    <a href="#modo-de-uso">Modo de uso</a> ·
    <a href="#desarrollo">Desarrollo</a> ·
    <a href="#galería">Galería</a> ·
    <a href="#licencia">Licencia</a>
</p>

## Qué es esto

Un intermediario entre una IA y tus servidores. Claude, o cualquier cliente MCP, pide conectarse por SSH, ejecutar un comando o cambiar un archivo; tú lo ves en un panel web y, solo si lo apruebas, se hace.

Configurar, desplegar o monitorizar un servidor deja de llevarte horas y pasa a ser cosa de un momento: la IA hace el trabajo pesado y te consulta justo cuando toca decidir.

Y si una propuesta no te convence, no hace falta empezar de cero. La deniegas, le explicas qué te parece mal y la IA la reformula con lo que le has dicho, hasta que el comando sea el que quieres.

> [!IMPORTANT]
> Se conecta a servidores de verdad. Échale un ojo a [Seguridad](#seguridad) antes de usarla.

## Funcionalidades

- **Aprobación humana:** ves el comando exacto antes de que se ejecute, y puedes aprobarlo una vez, aprobarlo para toda la sesión o denegarlo explicando el motivo.
- **Ediciones con diff:** antes de escribir en un archivo ves lo que se añade y lo que se quita.
- **Terminal en vivo:** la misma sesión SSH que usa la IA, para ver lo que pasa y escribir tú cuando haga falta, por ejemplo la contraseña de sudo.
- **Conexión desde el panel:** también puedes conectarte tú primero y pasarle a la IA el id de la sesión para que siga ella.
- **Contraseñas fuera del chat:** se escriben en el panel, y la IA no las recibe.
- **Claves SSH:** si quieres, genera una clave para cada servidor y no te vuelve a pedir la contraseña.
- **Nivel de riesgo:** cada acción lleva una etiqueta orientativa, y unos pocos comandos destructivos se bloquean siempre.
- **Sesiones con límite:** caducan por tiempo, por inactividad o por número de llamadas.
- **Avisos:** una notificación del sistema cuando hay algo esperando y no estás mirando el panel.
- **Sin rastro:** todo vive en la memoria y desaparece al apagarlo. En disco solo quedan las claves SSH y las direcciones de servidores que decidas guardar.

## Seguridad

Es una herramienta intermediaria: le da a la IA un único camino para trabajar en el servidor, sin saltarse pasos, y a ti el control de la shell que usa.

Esto es lo que tienes que saber:

- **El control completo es tuyo.** Si no sabes qué hace lo que te sugiere la IA, no lo aceptes. La etiqueta de riesgo solo orienta.
- **Enciéndela para usarla y apágala al terminar.** El panel no tiene contraseña: solo se abre desde tu equipo, pero no querrás dejarlo abierto y que alguien se siente en tu silla.
- **Úsala solo en localhost, nunca fuera.** Quien llegue al panel controla tus sesiones SSH.
- **Lo único que se guarda son las claves SSH y las direcciones de servidores**, y solo si tú quieres. Las ves y las borras desde el panel. Borrar una clave la quita de tu equipo; en el servidor sigue autorizada hasta que la quites de `~/.ssh/authorized_keys`.
- **Lo que la IA lee, le llega.** También un `.env` o una clave privada, si el usuario con el que conectas puede abrirlos.
- **La IA podría saltarse el panel si quisiera.** Si puede ejecutar comandos en tu equipo, podría conectarse a la web y aprobarse cosas ella misma. En meses de uso no ha ocurrido nunca, y se da por hecho que la IA no tiene malas intenciones, pero nada lo impide técnicamente.

Y para que te hagas una idea, esto es lo que puede hacer la IA:

| Acción | ¿Pide aprobación? |
|---|---|
| Abrir una sesión o entrar en una abierta | Sí |
| Ver qué sesiones hay abiertas y en qué servidor | No |
| Conectarse a un servidor | Sí |
| Ejecutar un comando | Sí, salvo que ya hayas aprobado ese mismo comando para toda la sesión |
| Escribir en un archivo | Sí, con el diff delante |
| Leer un archivo o preparar una edición | No, pero se ve en el panel |
| Desconectar o cerrar una sesión que abrió la IA | No |
| Desconectar o cerrar una sesión que conectaste tú | Sí |

## Modo de uso

Hace falta [Node](https://nodejs.org) 22 o superior y [pnpm](https://pnpm.io).

1. Instala las dependencias:
   ```bash
   pnpm install
   ```
2. Levanta el servidor y abre el panel en [localhost:4000](http://localhost:4000):
   ```bash
   pnpm start
   ```
   En Windows también puedes ejecutar `start-prod.ps1`.
3. Añade el MCP a tu cliente. En Claude Code, con este `.mcp.json` en la raíz de tu proyecto:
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

Y ya está listo: pídele a la IA lo que necesites y ve aprobando desde el panel. En [`integration/`](./integration/README.md) tienes también una skill que le enseña a usarlo.

## Desarrollo

```bash
pnpm run dev    # backend y panel, con recarga automática
pnpm run test   # tests
```

Node ejecutando TypeScript directamente con Express 5, el SDK de MCP y ssh2 en `backend/`, y Svelte 5 con Bootstrap 5, Tailwind 4 y xterm en `frontend/`. Los puertos y los límites se cambian en `backend/.env`, a partir de [`backend/.env.example`](./backend/.env.example).

## Galería

> Los datos de las capturas son inventados.

<p align="center">
    <img src="./.github/images/screenshot1.jpg" alt="Vista de una sesión" width="800"><br>
    <em>Una sesión: el comando que espera tu aprobación, el historial y la terminal en vivo.</em>
</p>

<p align="center">
    <img src="./.github/images/screenshot2.jpg" alt="Diff de una edición pendiente" width="800"><br>
    <em>Una edición de archivo, con lo que se quita y lo que se añade antes de aprobarla.</em>
</p>

<p align="center">
    <img src="./.github/images/screenshot3.jpg" alt="Portada del panel" width="800"><br>
    <em>La portada: tus servidores a un clic, una IA pidiendo entrar en tu sesión y la lista de sesiones.</em>
</p>

<p align="center">
    <img src="./.github/images/screenshot4.jpg" alt="Gestión de servidores y claves SSH con varias claves seleccionadas" width="800"><br>
    <em>La gestión: los servidores y claves que ya tienes, con varias claves seleccionadas.</em>
</p>

<p align="center">
    <img src="./.github/images/screenshot5.jpg" alt="Confirmación antes de borrar varias claves" width="800"><br>
    <em>Borrar varias claves de golpe, con la lista delante antes de confirmar.</em>
</p>

## Licencia

MIT, ver [LICENSE](./LICENSE).
