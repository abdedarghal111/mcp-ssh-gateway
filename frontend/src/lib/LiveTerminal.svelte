<!-- Terminal en vivo de una sesión: muestra la salida del PTY remoto y envía lo que se escribe. -->

<script lang="ts" module>
    import type { ITheme } from '@xterm/xterm'

    /** Valor de una variable del tema, para que xterm use los mismos colores que el resto del panel. */
    function themeVar(name: string): string {
        return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    }

    /** Colores de xterm sacados del tema. */
    function terminalTheme(): ITheme {
        return {
            background: themeVar('--gw-log-bg'),
            foreground: themeVar('--gw-text'),
            cursor: themeVar('--gw-accent'),
        }
    }
</script>

<script lang="ts">
    import { onMount } from 'svelte'
    import { Terminal } from '@xterm/xterm'
    import { FitAddon } from '@xterm/addon-fit'
    import '@xterm/xterm/css/xterm.css'
    import type { GatewayStore } from './GatewayStore.svelte.ts'

    let { store, sessionId }: { store: GatewayStore; sessionId: string } = $props()

    let container: HTMLDivElement

    onMount(() => {
        const terminal = new Terminal({
            convertEol: true,
            fontFamily: themeVar('--gw-mono'),
            fontSize: 13,
            theme: terminalTheme(),
        })
        const fitAddon = new FitAddon()
        terminal.loadAddon(fitAddon)
        terminal.open(container)

        // El PTY remoto tiene que conocer el tamaño real (si no, se queda en 80x24): se avisa al montar y en
        // cada ajuste.
        terminal.onResize(({ cols, rows }) => store.resizeTerminal(sessionId, cols, rows))
        fitAddon.fit()
        store.resizeTerminal(sessionId, terminal.cols, terminal.rows)

        terminal.onData((data) => store.sendTerminalInput(sessionId, data))
        const stopListening = store.listenTerminal(sessionId, {
            write: (chunk) => terminal.write(chunk),
            replace: (history) => {
                terminal.reset()
                terminal.write(history)
            },
        })

        const resizeObserver = new ResizeObserver(() => fitAddon.fit())
        resizeObserver.observe(container)

        return () => {
            resizeObserver.disconnect()
            stopListening()
            terminal.dispose()
        }
    })
</script>

<div class="tw:flex tw:w-full tw:flex-col tw:gap-2">
    <div class="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        <span class="tw:text-sm tw:text-gw-text-dim">terminal en vivo</span>
        <button class="btn btn-outline-gw-danger btn-sm tw:ml-auto" onclick={() => store.closeServer(sessionId)}>
            cerrar servidor
        </button>
    </div>
    {#if store.sudoWaitingSessionIds.has(sessionId)}
        <div class="gw-panel-soft gw-glow tw:p-2 tw:text-sm tw:text-gw-warn" role="status">
            ◐ sudo pide la contraseña: escríbela en la terminal y pulsa intro (la IA no la ve)
        </div>
    {/if}
    <div class="terminal-box" bind:this={container}></div>
    <p class="tw:mb-0 tw:text-sm tw:italic tw:text-gw-text-dim">
        lo que escribas aquí va directamente a la sesión SSH real: útil para contraseñas de sudo, verificación de host
        key, 2FA o cualquier prompt que el gateway no sepa manejar solo.
    </p>
</div>

<style>
    .terminal-box {
        box-sizing: border-box;
        width: 100%;
        height: 320px;
        overflow: hidden;
        padding: 0.5rem;
        border: 1px solid var(--gw-border);
        background: var(--gw-log-bg);
    }
</style>
