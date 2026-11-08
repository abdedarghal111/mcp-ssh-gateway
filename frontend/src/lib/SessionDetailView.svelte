<!-- Detalle de una sesión: su cabecera, el registro de acciones y la terminal en vivo si hay servidor conectado. -->

<script lang="ts">
    import LiveTerminal from './LiveTerminal.svelte'
    import LogEntry from './LogEntry.svelte'
    import SessionSummary from './SessionSummary.svelte'
    import { SessionState } from './SessionState.ts'
    import type { GatewayStore } from './GatewayStore.svelte.ts'
    import type { Session } from './types.ts'

    let { store, session }: { store: GatewayStore; session: Session } = $props()

    let items = $derived(store.itemsOf(session.id))
    let isConnected = $derived(store.connectedSessionIds.has(session.id))
    let isClosed = $derived(session.status === 'closed')
    let log: HTMLDivElement | undefined = $state()

    // Baja al final del registro cada vez que cambia el número de acciones.
    $effect(() => {
        const count = items.length
        if (log && count > 0) {
            log.scrollTop = log.scrollHeight
        }
    })
</script>

<button class="btn btn-link tw:mb-4 tw:p-0 tw:text-gw-text-dim tw:no-underline" onclick={() => store.openSession(null)}>
    <i class="fa-solid fa-chevron-left" aria-hidden="true"></i> volver a sesiones
</button>

<div class="gw-panel tw:flex tw:flex-wrap tw:items-center tw:gap-4 tw:rounded-b-none tw:p-4">
    <SessionSummary {session} status={store.statusOf(session)} />
    <div class="tw:flex tw:gap-2">
        <button class="btn btn-outline-secondary btn-sm" disabled={!isConnected} onclick={() => store.closeServer(session.id)}>
            cerrar servidor
        </button>
        <button class="btn btn-outline-gw-danger btn-sm" disabled={isClosed} onclick={() => store.closeSession(session.id)}>
            cerrar sesión
        </button>
    </div>
</div>

<div class="gw-log" bind:this={log}>
    {#each items as item (item.id)}
        <LogEntry {store} {item} />
    {:else}
        <p class="tw:mb-0 tw:text-sm tw:text-gw-text-dim">(sin actividad todavía en esta sesión)</p>
    {/each}
</div>

{#if isClosed}
    <div class="gw-panel-soft tw:rounded-t-none tw:p-2 tw:text-sm tw:text-gw-text-dim">
        [solo lectura] sesión cerrada{session.closedAt ? ` hace ${SessionState.minutesSince(session.closedAt)} min` : ''}:
        sigue disponible mientras el gateway no se reinicie.
    </div>
{:else if isConnected}
    <div class="gw-panel tw:rounded-t-none tw:p-2">
        <LiveTerminal {store} sessionId={session.id} />
    </div>
{:else}
    <div class="gw-panel-soft tw:rounded-t-none tw:p-2 tw:text-sm tw:text-gw-text-dim">
        todavía no se ha abierto ningún servidor en esta sesión: se abre solo cuando la IA ejecuta el primer comando.
    </div>
{/if}
