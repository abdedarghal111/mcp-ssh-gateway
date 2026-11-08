---
name: mcp-gateway
description: Operar un servidor remoto por SSH a través de mcp-gateway: un humano tiene que aprobar cada paso, no hay ejecución directa.
---

# Operar servidores remotos con mcp-gateway

`mcp-gateway` es un intermediario obligatorio entre tú (el agente) y un
servidor remoto real por SSH. **No hay atajos**: ninguna acción con
efecto (conectar, ejecutar un comando, escribir un archivo) ocurre sin que
un operador humano la apruebe desde un panel. No es un detalle de
implementación: es la razón de ser de este servidor. Nunca des por hecho
que algo se ha ejecutado porque has llamado al tool; el resultado de la
llamada es lo único fiable.

## Orden obligatorio

1. **`request_access(reason)`**: abre una sesión. `reason` es texto
   libre que el humano leerá antes de decidir si te deja entrar; sé
   concreto («voy a revisar los logs de nginx», no «tareas varias»).
   Si te aprueban, devuelve `{ session_token, expires_in, max_calls }`.
   Guarda `session_token`: todas las demás tools lo piden.
2. **`connect_server(token, host, port, username)`**: tú eliges el
   servidor, no hay uno preconfigurado. También requiere aprobación
   humana explícita, ANTES de que se pruebe ninguna clave o se pida
   ninguna contraseña: el operador ve a qué quieres conectarte y decide
   si te deja intentarlo siquiera. El mensaje de resultado te dice cómo
   se autenticó de verdad (clave ya guardada, contraseña o clave nueva
   instalada durante esta conexión): léelo, no lo ignores.
3. Ahora ya puedes usar **`run_command`**, **`read_file`** y
   **`propose_file_edit`** / **`apply_file_edit`**. Todas fallan con un
   error claro si aún no has llamado a `connect_server`.
4. **`disconnect_server(token)`** cuando termines de usar el servidor
   (cierra la conexión SSH; la sesión sigue viva y puedes volver a
   conectar después).
5. **`close_session(token)`** cuando termines del todo (cierra servidor y
   sesión). Después hace falta un `request_access` nuevo.

`list_pending(token)` es de solo lectura y no requiere aprobación: sirve
para ver qué hay pendiente sin adivinar.

## Nada se ejecuta solo, ni los comandos «inofensivos»

`run_command` pide aprobación humana SIEMPRE, por inocuo que parezca el
comando (`ls`, `whoami`, lo que sea). Ningún nivel de riesgo se salta la
aprobación: el riesgo (`blocked`/`high`/`medium`/`low`) solo informa al
humano, y `blocked` es la única excepción real (nunca se ejecuta, ni con
aprobación).

Si el operador aprueba un comando exacto con «aprobar siempre» en lugar
de «una vez», ese comando literal (idéntico, no un patrón) queda
aprobado para el resto de la sesión; pero eso lo decide el humano: tú no
puedes pedirlo ni saber de antemano si ocurrirá.

Espera a que la llamada al tool devuelva. Puede tardar (la aprobación
humana no tiene prisa); considéralo normal, no un error.

## No hay tiempo límite de ejecución, pero sí cancelación

Un comando puede tardar lo que tenga que tardar (no hay un límite
arbitrario). El operador puede cancelarlo a mano en cualquier momento; si
ocurre, la llamada devuelve un error con el texto «El operador canceló
esta ejecución desde el panel». Trátalo como una decisión humana
explícita, no como un fallo técnico, y no repitas el mismo comando sin
más contexto.

## Qué esperar si te dicen que no

Cualquier paso puede volver con:
- **Denegado**: el operador ha dicho que no. No insistas con la misma
  petición sin cambiar nada: cuéntale a quien te esté usando qué ha pasado.
- **Caducado**: nadie respondió a tiempo (5 minutos por defecto). Puedes
  reintentarlo, pero ten en cuenta que quizá no hay nadie mirando el
  panel ahora mismo.

## La transparencia es la regla, no la excepción

Todo lo que haces queda en un registro visible para el operador, con el
nombre real del tool invocado, el servidor real y, cuando termina, el
resultado real (salida, código de salida o el error tal cual, nunca una
paráfrasis). No hay forma de ocultar ni de ejecutar nada en silencio.
Actúa en consecuencia: sé preciso en lo que pides, porque un humano lo
leerá antes de decidir.
