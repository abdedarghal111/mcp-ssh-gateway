---
name: diseno-terminal
description: Sistema de diseño «terminal verde» del panel de mcp-gateway: tipografía, colores, piezas, estados, iconos y avisos. Úsala siempre que vayas a tocar App.svelte, cualquier componente .svelte, app.css o los textos de la interfaz, o a crear una pantalla nueva.
---

# Diseño: terminal verde

Un terminal de fósforo verde sobre negro, con la claridad de una consola de operador: se ve qué pide la IA, cuánto riesgo tiene y qué ha pasado de verdad. Los estilos están en `frontend/src/app.css` (variables y clases `gw-*`) y en el marcado de los componentes: Bootstrap para los componentes y Tailwind con el prefijo `tw:` para la maquetación.

## Tipografía

- Una sola familia, monoespaciada y del sistema: `--gw-mono` (Cascadia Code, Consolas, Fira Code…). Bootstrap y xterm la heredan.
- La jerarquía se marca con peso, tamaño y color, no con otra fuente.

## Colores

Siempre con las variables, nunca con valores sueltos:

- Fondo `--gw-bg` `#060a06`; superficies `--gw-surface` `#0a120a` y `--gw-surface-2` `#0e1a0e`; bordes `--gw-border` `#1f3d1f`.
- Texto `--gw-text` `#b8ffb8`, destacado `--gw-text-bright` `#ccffcc` y apagado `--gw-text-dim` `#5f8f5f`.
- Acento verde `--gw-accent` `#39ff6a` para lo principal, lo que está en marcha y lo añadido en un diff.
- Ámbar `--gw-warn` `#ffb000` para esperar una decisión, el riesgo medio y lo caducado.
- Rojo `--gw-danger` `#ff5f5f` para denegar, cancelar, el riesgo alto, los errores y lo borrado en un diff.
- Las variables `--bs-*` de Bootstrap se redefinen en `app.css` para que sus componentes salgan ya con el tema.
- En Tailwind, los mismos colores son utilidades `gw-*`: `tw:text-gw-accent`, `tw:bg-gw-surface`, `tw:border-gw-border`…

## Piezas

- Recuadro: `gw-panel` (borde y fondo `--gw-surface`); `gw-panel-soft` (`--gw-surface-2`) para lo secundario o lo de solo lectura.
- `gw-glow` con borde de acento para lo que espera respuesta, como una solicitud entrante.
- `gw-alert-error` para la franja de error.
- `gw-clickable` para las filas que abren algo.
- Insignias: `SessionStatusBadge` (`badge-status-*`) para el estado de la sesión y `RiskBadge` (`badge-risk-*`) para el riesgo.
- Estados con símbolo y texto: `●` ejecutando, `◐` esperando, `◇` conectado sin nada, `○` sin nada o cerrada.
- `gw-host-tag` para el servidor (`@host`) y el nombre real del tool (`run_command()`).
- Registro (`gw-log`): cada entrada es una tarjeta `gw-panel` propia, con borde rojo si acabó mal (denegada, bloqueada, con error o con exit distinto de 0). Sin repetir lo que ya se sabe (el servidor de la cabecera, «aprobado», etiquetas de sección):
  - Primera fila: un verbo en `gw-log-prompt` y sobre qué actúa (`$ comando`, `leer /ruta`, `editar /ruta`, `conectar a usuario@host`…), el riesgo y la hora.
  - Debajo, solo si aporta: cómo acabó cuando no es lo normal («denegado», «expiró sin respuesta», «bloqueado por política: no se ejecutó») o una nota corta del resultado («conectado», «conexión cerrada»).
  - El resultado real y el diff de lo ya decidido van plegados en un `<details>` («salida (exit N)», «contenido», «diff»); al desplegarlos, en su caja con borde y fondo de terminal (`gw-log-output`), con los errores en rojo (`gw-log-error`).
  - Lo que espera aprobación usa la misma tarjeta, con el diff a la vista y los botones debajo.
- Diffs con `gw-diff-add`, `gw-diff-del` y `gw-diff-ctx`.
- `gw-cursor-blink` para lo que sigue en marcha.
- La terminal en vivo (`LiveTerminal.svelte`) usa xterm con los colores del tema.
- Botones: `btn-gw-accent` para la acción principal, `btn-outline-secondary` para las secundarias y `btn-outline-gw-danger` para denegar, cancelar o cerrar. Las acciones son siempre botones, nunca enlaces.
- Títulos de bloque con `gw-section-title` (versalitas pequeñas y apagadas), con el recuento a la derecha.
- Vacíos entre paréntesis y apagados: «(ninguna todavía)».
- Las pantallas nuevas se construyen con estas mismas piezas.

## Reglas

- Siempre oscuro: un solo mundo visual, que no sigue la preferencia del sistema.
- Legibilidad primero: contraste alto y todo visible de un vistazo, con el contenido centrado y un ancho máximo de 980 px; la vista de una sesión llega a 1600 px porque pone el historial y la terminal lado a lado.
- Todo cabe en el alto de la ventana: la página no tiene scroll, lo llevan las listas. Lo que se consulta de vez en cuando (detalles, borrados) va en su propia vista, que se abre con un botón y tiene su «volver»; nunca en una ventana emergente.
- Las confirmaciones son lo único emergente, siempre con `ConfirmDialog`: nunca con `confirm()`, `alert()` ni otros avisos del navegador.
- Colores planos; el único brillo es el resplandor verde del acento.
- Textos cortos, en minúscula y en el tono de una consola («aprobar una vez», «expiró sin respuesta»), en español de España.
- Junto a cada etiqueta amable va siempre lo que pasa de verdad por debajo: el nombre real del tool (al pasar el ratón), el comando exacto, el diff y el resultado real con su código de salida.
- Lo que escribe la IA se muestra como lo que es, sin verificar, y nunca se interpreta como marcado.
- Los secretos no se muestran nunca, salvo la contraseña que la persona está escribiendo, si pulsa el ojo. Los campos de contraseña empiezan tapados, con `autocomplete="off"`, `spellcheck="false"` y una nota que recuerda que la IA no la ve.
- Las acciones que cortan algo en marcha piden confirmación y quedan lejos del sitio donde estaba «aprobar», para que un doble clic no las active.
- Los iconos son de Font Awesome (`<i class="fa-solid fa-…">`). Los botones que solo llevan icono tienen `aria-label`.
- Los errores van en una franja con borde rojo encima de todo, empezando por `!`.
- Lo que llega mientras la pestaña no se mira se avisa con una notificación del sistema (`notify.ts`); si la pestaña está a la vista, basta con verlo aparecer.
- Las animaciones respetan `prefers-reduced-motion`.
