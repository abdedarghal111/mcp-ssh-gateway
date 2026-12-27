<!-- Terminal en vivo de una sesión: muestra la salida del PTY remoto y envía lo que se escribe. -->

<script lang="ts">
    import { onMount } from 'svelte'
    import { XtermView } from './XtermView.ts'
    import type { TerminalFeed } from './TerminalFeed.svelte.ts'

    let { feed }: { feed: TerminalFeed } = $props()

    let container: HTMLDivElement

    onMount(() => {
        const view = new XtermView(container, feed)
        return () => view.dispose()
    })
</script>

<div class="tw:flex tw:w-full tw:flex-col tw:gap-2">
    <div class="tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        <span class="tw:text-sm tw:text-gw-text-dim">terminal en vivo</span>
        <button class="btn btn-outline-gw-danger btn-sm tw:ml-auto" onclick={() => feed.close()}>
            cerrar servidor
        </button>
    </div>
    {#if feed.waitingForSudo}
        <div class="gw-panel-soft gw-glow tw:p-2 tw:text-sm tw:text-gw-warn" role="status">
            ◐ sudo pide la contraseña: escríbela en la terminal y pulsa intro (la IA no la ve)
        </div>
    {/if}
    <!-- El marco va aparte: xterm cuenta las filas con la altura de su caja y, si incluyera el padding y el borde,
         pintaría una de más, que saldría recortada. -->
    <div class="terminal-box">
        <div class="tw:h-full tw:overflow-hidden" bind:this={container}></div>
    </div>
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
        padding: 0.5rem;
        border: 1px solid var(--gw-border);
        background: var(--gw-log-bg);
    }
</style>
