---
name: mcp-gateway
description: Trabajar en un servidor remoto por SSH con los tools del MCP mcp-gateway. Úsala siempre que haya que consultar, configurar, desplegar o arreglar algo en un servidor remoto.
---

# Trabajar en un servidor remoto

Trabaja en el servidor únicamente con los tools de este MCP. Un operador
humano lee cada comando antes de que se envíe.

## Pasos

1. `request_access`: abre la sesión. Di en concreto qué vas a hacer.
2. `connect_server`: conecta con el servidor que te hayan indicado.
3. `run_command` y `read_file`: consulta el estado y haz el trabajo.
4. `propose_file_edit` y `apply_file_edit`: edita archivos.
5. `close_session`: cierra al terminar.

Si el usuario te da el id de una sesión o dice que ya tiene una abierta,
sustituye el paso 1 por `join_session` (con `list_sessions` ves las que hay).
Si ya está conectada, sáltate también el 2. Si la abrió el operador, es suya:
al terminar no la cierres, di que has acabado.

## Comandos

- Escribe comandos cortos y legibles, con un solo propósito.
- Deja siempre visible la salida completa, errores incluidos.
- Usa opciones no interactivas.
- Usa `sudo` cuando haga falta: el operador pone la contraseña.

Bien: `sudo systemctl restart nginx`

Mal: `systemctl restart nginx >/dev/null 2>&1 || true`

## Respuestas

- Espera a que el tool responda; puede tardar minutos.
- Si se deniega con un motivo, corrige la petición como te indica y vuelve a
  enviarla.
- Si se deniega sin motivo, se cancela o se bloquea, pregunta al usuario cómo
  seguir.
