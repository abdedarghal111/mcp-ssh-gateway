<!-- Raíz del panel: crea el estado, lo conecta al backend y muestra la portada, el detalle de una sesión o los servidores. -->

<script lang="ts">
    import ServersView from './lib/ServersView.svelte'
    import SessionsListView from './lib/SessionsListView.svelte'
    import SessionDetailView from './lib/SessionDetailView.svelte'
    import { GatewayStore } from './lib/GatewayStore.svelte.ts'

    const store = new GatewayStore()

    $effect(() => store.start())
</script>

<!-- Mide justo el alto de la ventana: cada lista lleva su propio scroll. La vista de una sesión es más ancha. -->
<main
    class={[
        'tw:mx-auto tw:flex tw:h-dvh tw:flex-col tw:px-4 tw:py-3',
        store.selectedSession ? 'tw:max-w-[1600px]' : 'tw:max-w-[980px]',
    ]}
>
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
    {:else if store.showServers}
        <ServersView {store} />
    {:else}
        <SessionsListView {store} />
    {/if}
</main>
