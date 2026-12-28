<!-- Vista principal: conectar a un servidor, las solicitudes que esperan respuesta y las sesiones. -->

<script lang="ts">
    import ConnectForm from './ConnectForm.svelte'
    import LogEntry from './LogEntry.svelte'
    import SavedList from './SavedList.svelte'
    import SessionSummary from './SessionSummary.svelte'
    import { SessionState } from './SessionState.ts'
    import type { GatewayStore } from './GatewayStore.svelte.ts'

    let { store }: { store: GatewayStore } = $props()

    let incoming = $derived(
        store.pending.filter((item) => (item.type === 'session_request' || item.type === 'join_session') && item.status === 'pending'),
    )

    /** Número de acciones de una sesión, sin contar la solicitud que la abrió. */
    function commandCount(sessionId: string): number {
        return store.itemsOf(sessionId).length
    }

    /** Abre la sesión al pulsar Intro sobre su fila. */
    function onRowKey(event: KeyboardEvent, sessionId: string): void {
        if (event.key === 'Enter') {
            store.openSession(sessionId)
        }
    }
</script>

<nav class="gw-panel tw:mb-4 tw:flex tw:items-center tw:px-4 tw:py-2">
    <span class="tw:font-bold tw:text-gw-text-bright"><span class="gw-brand-dot">●</span> mcp-gateway</span>
</nav>

<div class="gw-section-title tw:mb-2">conectar a un servidor</div>
<div class="gw-panel tw:mb-4 tw:p-4">
    <ConnectForm {store} />
    <SavedList {store} />
</div>

<div class="tw:mb-2 tw:flex tw:items-baseline tw:justify-between">
    <span class="gw-section-title">solicitudes entrantes</span>
    <span class="tw:text-sm tw:text-gw-text-dim">{incoming.length} esperando tu respuesta</span>
</div>

<div class="tw:flex tw:max-h-[40dvh] tw:shrink-0 tw:flex-col tw:gap-2 tw:overflow-y-auto">
    {#each incoming as item (item.id)}
        <div class="gw-panel-soft gw-glow tw:shrink-0 tw:p-4">
            <LogEntry {store} {item} />
        </div>
    {:else}
        <p class="tw:mb-0 tw:text-sm tw:text-gw-text-dim">(ninguna)</p>
    {/each}
</div>

<div class="tw:mt-4 tw:mb-2 tw:flex tw:items-baseline tw:justify-between">
    <span class="gw-section-title">sesiones</span>
    <span class="tw:text-sm tw:text-gw-text-dim">{store.sessions.length} · las cerradas siguen visibles en memoria</span>
</div>

<!-- Llena lo que queda de la ventana, con su propio scroll. -->
<div class="tw:flex tw:min-h-0 tw:flex-1 tw:flex-col tw:gap-2 tw:overflow-y-auto">
    {#each store.sessions as session (session.id)}
        <div
            class={['gw-panel gw-clickable tw:flex tw:shrink-0 tw:items-center tw:gap-4 tw:p-4', session.status === 'closed' && 'tw:opacity-75']}
            role="button"
            tabindex="0"
            onclick={() => store.openSession(session.id)}
            onkeydown={(event) => onRowKey(event, session.id)}
        >
            <SessionSummary {session} status={store.statusOf(session)} />
            <div class="tw:text-right tw:text-sm tw:text-gw-text-dim">
                {#if store.terminalOf(session.id).waitingForSudo}
                    <div class="tw:text-gw-warn">◐ sudo espera contraseña</div>
                {/if}
                <div>{commandCount(session.id)} comandos</div>
                <div>{SessionState.timeInfo(session)}</div>
            </div>
            <i class="fa-solid fa-chevron-right tw:text-gw-text-dim" aria-hidden="true"></i>
        </div>
    {:else}
        <p class="tw:text-sm tw:text-gw-text-dim">(ninguna todavía)</p>
    {/each}
</div>
