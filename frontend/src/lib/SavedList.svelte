<!--
    Servidores a mano para conectar con un clic: los guardados y los que tienen clave SSH. El detalle y el borrado
    están en su propia vista, `ServersView`.
-->

<script lang="ts">
    import type { GatewayStore } from './GatewayStore.svelte.ts'

    let { store }: { store: GatewayStore } = $props()

    // De una clave cuyo fichero no dice el servidor solo se conoce el nombre: se gestiona, pero no sirve para conectar.
    let connectable = $derived(store.savedServers.filter((server) => server.address.includes('@')))

    // Se leen al abrir la portada: al volver de una sesión puede haber una clave nueva.
    $effect(() => {
        store.loadSaved()
    })
</script>

{#if store.savedServers.length > 0}
    <div class="tw:mt-3 tw:mb-2 tw:flex tw:items-center tw:justify-between">
        <span class="gw-section-title">tus servidores</span>
        <button class="btn btn-outline-secondary btn-sm" onclick={() => store.openServers()}>gestionar</button>
    </div>
    <!-- El relleno vertical deja sitio al resplandor y al salto de la fila señalada. -->
    <div class="tw:grid tw:max-h-[min(11rem,14dvh)] tw:gap-2 tw:overflow-y-auto tw:py-1 tw:sm:grid-cols-2">
        {#each connectable as { address, key } (address)}
            <button
                class="gw-panel-soft gw-clickable tw:truncate tw:px-3 tw:py-1.5 tw:text-left tw:font-mono tw:text-sm tw:text-gw-text"
                title={key ? `conectar a ${address} con su clave` : `conectar a ${address}: pedirá la contraseña`}
                onclick={() => store.connectServer(address)}
            >
                <i class={['fa-solid tw:mr-1', key ? 'fa-key tw:text-gw-accent' : 'fa-server tw:text-gw-text-dim']} aria-hidden="true"></i>
                {address}
            </button>
        {/each}
    </div>
{/if}
