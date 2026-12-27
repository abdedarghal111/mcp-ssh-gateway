<!-- Raíz del panel: crea el estado, lo conecta al backend y muestra la lista de sesiones o el detalle de una. -->

<script lang="ts">
    import SessionsListView from './lib/SessionsListView.svelte'
    import SessionDetailView from './lib/SessionDetailView.svelte'
    import { GatewayStore } from './lib/GatewayStore.svelte.ts'

    const store = new GatewayStore()

    $effect(() => store.start())
</script>

<!-- La vista de una sesión es más ancha y mide justo el alto de la ventana: cada panel lleva su propio scroll. -->
<main
    class={[
        'tw:mx-auto tw:px-4',
        store.selectedSession ? 'tw:flex tw:h-dvh tw:max-w-[1600px] tw:flex-col tw:py-3' : 'tw:max-w-[980px] tw:py-6',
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
    {:else}
        <SessionsListView {store} />
    {/if}
</main>
