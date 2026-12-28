<!--
    Detalle de una sesión: su cabecera; a la izquierda, lo que espera aprobación y, debajo, el historial de
    acciones; a la derecha, la terminal en vivo.
-->

<script lang="ts">
    import ConnectForm from './ConnectForm.svelte'
    import LiveTerminal from './LiveTerminal.svelte'
    import LogEntry from './LogEntry.svelte'
    import SessionSummary from './SessionSummary.svelte'
    import { SessionState } from './SessionState.ts'
    import { PendingState } from './PendingState.ts'
    import type { GatewayStore } from './GatewayStore.svelte.ts'
    import type { Session } from './types.ts'

    let { store, session }: { store: GatewayStore; session: Session } = $props()

    let items = $derived(store.itemsOf(session.id))
    // Lo ya decidido va al historial; lo que espera tu decisión, en su propio bloque.
    let history = $derived(items.filter((item) => item.status !== 'pending'))
    let waiting = $derived(items.filter((item) => item.status === 'pending'))
    let terminal = $derived(store.terminalOf(session.id))
    let isConnected = $derived(terminal.connected)
    let isClosed = $derived(session.status === 'closed')
    // El último intento de conexión: mientras está en marcha no se ofrece otro y, si falla, rellena el formulario.
    let lastConnect = $derived(items.findLast((item) => item.type === 'connect_server'))
    let isConnecting = $derived(!!lastConnect && PendingState.isRunning(lastConnect))
    let copied = $state(false)
    let log: HTMLDivElement | undefined = $state()

    /** Copia el id de la sesión, que la IA necesita para pedir entrar en ella con join_session. */
    async function copyId(): Promise<void> {
        await navigator.clipboard.writeText(session.id)
        copied = true
        setTimeout(() => (copied = false), 2000)
    }

    // Baja al final del historial cuando cambia el número de acciones o de pendientes, que le quitan altura.
    $effect(() => {
        const count = history.length + waiting.length
        if (log && count > 0) {
            log.scrollTop = log.scrollHeight
        }
    })
</script>

<button class="btn btn-link tw:mb-2 tw:self-start tw:p-0 tw:text-gw-text-dim tw:no-underline" onclick={() => store.openSession(null)}>
    <i class="fa-solid fa-chevron-left" aria-hidden="true"></i> volver a sesiones
</button>

<div class="gw-panel tw:mb-3 tw:flex tw:flex-wrap tw:items-center tw:gap-x-4 tw:gap-y-2 tw:px-4 tw:py-2">
    <SessionSummary {session} status={store.statusOf(session)} />
    <div class="tw:flex tw:gap-2">
        <button class="btn btn-outline-secondary btn-sm" disabled={isClosed} title={session.id} onclick={copyId}>
            <i class={['fa-solid', copied ? 'fa-check' : 'fa-copy']} aria-hidden="true"></i>
            {copied ? 'id copiado' : 'copiar id para la IA'}
        </button>
        <button class="btn btn-outline-secondary btn-sm" disabled={!isConnected} onclick={() => terminal.close()}>
            cerrar servidor
        </button>
        <button class="btn btn-outline-gw-danger btn-sm" disabled={isClosed} onclick={() => store.closeSession(session.id)}>
            cerrar sesión
        </button>
    </div>
</div>

<!-- Llena lo que queda de la ventana: dos columnas o, en pantallas estrechas, dos filas. -->
<div class="tw:grid tw:min-h-0 tw:flex-1 tw:grid-rows-[minmax(0,3fr)_minmax(0,2fr)] tw:gap-4 tw:lg:grid-cols-2 tw:lg:grid-rows-1">
    <div class="tw:flex tw:min-h-0 tw:min-w-0 tw:flex-col tw:gap-2">
        <!-- Encima del historial, para verlo y decidir sin bajar; en esta columna no mueve la terminal. -->
        {#if waiting.length > 0}
            <div class="tw:flex tw:items-baseline tw:justify-between">
                <span class="gw-section-title">esperando tu aprobación</span>
                <span class="tw:text-sm tw:text-gw-warn">◐ {waiting.length}</span>
            </div>
            <div class="tw:flex tw:min-h-0 tw:flex-col tw:gap-2 tw:overflow-y-auto">
                {#each waiting as item (item.id)}
                    <div class="gw-panel-soft gw-glow tw:shrink-0 tw:p-3">
                        <LogEntry {store} {item} />
                    </div>
                {/each}
            </div>
        {/if}

        <!-- En pantallas estrechas no caben los dos: mientras algo espera, el historial le deja su sitio. -->
        <div class={['tw:flex tw:items-baseline tw:justify-between', waiting.length > 0 && 'tw:max-lg:hidden']}>
            <span class="gw-section-title">historial</span>
            <span class="tw:text-sm tw:text-gw-text-dim">{history.length} acciones</span>
        </div>
        <div class={['gw-log tw:min-h-12 tw:flex-1', waiting.length > 0 && 'tw:max-lg:hidden']} bind:this={log}>
            <!-- Cada acción ya decidida es una tarjeta propia; si acabó mal, con el borde en rojo. -->
            {#each history as item (item.id)}
                <div class={['gw-panel tw:p-3', PendingState.isFailure(item) && 'tw:border-gw-danger']}>
                    <LogEntry {store} {item} />
                </div>
            {:else}
                <p class="tw:mb-0 tw:text-sm tw:text-gw-text-dim">(sin actividad todavía en esta sesión)</p>
            {/each}
        </div>
    </div>

    <div class="tw:flex tw:min-h-0 tw:min-w-0 tw:flex-col tw:gap-2">
        <span class="gw-section-title">terminal</span>
        {#if isClosed}
            <div class="gw-panel-soft tw:p-2 tw:text-sm tw:text-gw-text-dim">
                [solo lectura] sesión cerrada{session.closedAt ? ` hace ${SessionState.minutesSince(session.closedAt)} min` : ''}:
                sigue disponible mientras el gateway no se reinicie.
            </div>
        {:else if isConnected}
            <div class="gw-panel tw:min-h-0 tw:flex-1 tw:p-2">
                <LiveTerminal feed={terminal} />
            </div>
        {:else if isConnecting}
            <div class="gw-panel-soft tw:p-2 tw:text-sm tw:text-gw-text-dim">
                conectando a {lastConnect?.host}…
            </div>
        {:else}
            <div class="gw-panel-soft tw:p-3">
                <p class="tw:mb-2 tw:text-sm tw:text-gw-text-dim">
                    no hay ningún servidor conectado: lo abre la IA con connect_server, o tú desde aquí
                </p>
                <ConnectForm {store} sessionId={session.id} address={lastConnect?.host} />
            </div>
        {/if}
    </div>
</div>
