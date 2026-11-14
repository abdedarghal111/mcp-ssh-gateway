<!-- Vista principal: las solicitudes de sesión que esperan respuesta y la lista de sesiones. -->

<script lang="ts">
    import LogEntry from './LogEntry.svelte'
    import SessionSummary from './SessionSummary.svelte'
    import { SessionState } from './SessionState.ts'
    import type { GatewayStore } from './GatewayStore.svelte.ts'

    let { store }: { store: GatewayStore } = $props()

    let incoming = $derived(store.pending.filter((item) => item.type === 'session_request' && item.status === 'pending'))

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

<nav class="gw-panel tw:mb-6 tw:flex tw:items-center tw:px-4 tw:py-2">
    <span class="tw:font-bold tw:text-gw-text-bright"><span class="gw-brand-dot">●</span> mcp-gateway</span>
</nav>

<div class="tw:mb-2 tw:flex tw:items-baseline tw:justify-between">
    <span class="gw-section-title">solicitudes entrantes</span>
    <span class="tw:text-sm tw:text-gw-text-dim">{incoming.length} esperando tu respuesta</span>
</div>

{#each incoming as item (item.id)}
    <div class="gw-panel-soft gw-glow tw:mb-4 tw:p-4">
        <LogEntry {store} {item} />
    </div>
{:else}
    <p class="tw:text-sm tw:text-gw-text-dim">(ninguna)</p>
{/each}

<div class="tw:mt-6 tw:mb-2 tw:flex tw:items-baseline tw:justify-between">
    <span class="gw-section-title">sesiones</span>
    <span class="tw:text-sm tw:text-gw-text-dim">{store.sessions.length} · las cerradas siguen visibles en memoria</span>
</div>

<div class="tw:flex tw:flex-col tw:gap-2">
    {#each store.sessions as session (session.id)}
        <div
            class={['gw-panel gw-clickable tw:flex tw:items-center tw:gap-4 tw:p-4', session.status === 'closed' && 'tw:opacity-75']}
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
