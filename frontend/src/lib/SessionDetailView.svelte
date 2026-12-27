<!--
    Detalle de una sesión: su cabecera; a la izquierda, lo que espera aprobación y, debajo, el historial de
    acciones; a la derecha, la terminal en vivo.
-->

<script lang="ts">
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
    let log: HTMLDivElement | undefined = $state()

    // Baja al final del historial cada vez que cambia el número de acciones.
    $effect(() => {
        const count = history.length
        if (log && count > 0) {
            log.scrollTop = log.scrollHeight
        }
    })
</script>

<button class="btn btn-link tw:mb-4 tw:p-0 tw:text-gw-text-dim tw:no-underline" onclick={() => store.openSession(null)}>
    <i class="fa-solid fa-chevron-left" aria-hidden="true"></i> volver a sesiones
</button>

<div class="gw-panel tw:mb-4 tw:flex tw:flex-wrap tw:items-center tw:gap-4 tw:p-4">
    <SessionSummary {session} status={store.statusOf(session)} />
    <div class="tw:flex tw:gap-2">
        <button class="btn btn-outline-secondary btn-sm" disabled={!isConnected} onclick={() => terminal.close()}>
            cerrar servidor
        </button>
        <button class="btn btn-outline-gw-danger btn-sm" disabled={isClosed} onclick={() => store.closeSession(session.id)}>
            cerrar sesión
        </button>
    </div>
</div>

<div class="tw:grid tw:gap-4 tw:lg:grid-cols-2">
    <div class="tw:flex tw:min-w-0 tw:flex-col tw:gap-2">
        <!-- Encima del historial, para verlo y decidir sin bajar; en esta columna no mueve la terminal. -->
        {#if waiting.length > 0}
            <div class="tw:flex tw:items-baseline tw:justify-between">
                <span class="gw-section-title">esperando tu aprobación</span>
                <span class="tw:text-sm tw:text-gw-warn">◐ {waiting.length}</span>
            </div>
            {#each waiting as item (item.id)}
                <div class="gw-panel-soft gw-glow tw:mb-2 tw:p-4">
                    <LogEntry {store} {item} />
                </div>
            {/each}
        {/if}

        <div class="tw:flex tw:items-baseline tw:justify-between">
            <span class="gw-section-title">historial</span>
            <span class="tw:text-sm tw:text-gw-text-dim">{history.length} acciones</span>
        </div>
        <div class="gw-log" bind:this={log}>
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

    <div class="tw:flex tw:min-w-0 tw:flex-col tw:gap-2">
        <span class="gw-section-title">terminal</span>
        {#if isClosed}
            <div class="gw-panel-soft tw:p-2 tw:text-sm tw:text-gw-text-dim">
                [solo lectura] sesión cerrada{session.closedAt ? ` hace ${SessionState.minutesSince(session.closedAt)} min` : ''}:
                sigue disponible mientras el gateway no se reinicie.
            </div>
        {:else if isConnected}
            <div class="gw-panel tw:p-2">
                <LiveTerminal feed={terminal} />
            </div>
        {:else}
            <div class="gw-panel-soft tw:p-2 tw:text-sm tw:text-gw-text-dim">
                todavía no se ha abierto ningún servidor en esta sesión: se abre cuando la IA llama a connect_server.
            </div>
        {/if}
    </div>
</div>
