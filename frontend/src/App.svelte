<!-- Raíz del panel: crea el estado, lo conecta al backend y muestra la lista de sesiones o el detalle de una. -->

<script lang="ts">
    import SessionsListView from './lib/SessionsListView.svelte'
    import SessionDetailView from './lib/SessionDetailView.svelte'
    import { GatewayStore } from './lib/GatewayStore.svelte.ts'

    const store = new GatewayStore()

    $effect(() => store.start())
</script>

<main class="tw:mx-auto tw:max-w-[980px] tw:px-4 tw:py-6">
    {#if store.error}
        <div class="alert gw-alert-error tw:py-2 tw:text-sm" role="alert">! {store.error}</div>
    {/if}

    <div class={['tw:mb-2 tw:text-right tw:text-sm', store.connected ? 'tw:text-gw-accent' : 'tw:text-gw-text-dim']}>
        {store.connected ? '● conectado' : '○ reconectando…'}
    </div>

    {#if store.selectedSession}
        {#key store.selectedSession.id}
            <SessionDetailView {store} session={store.selectedSession} />
        {/key}
    {:else}
        <SessionsListView {store} />
    {/if}
</main>
