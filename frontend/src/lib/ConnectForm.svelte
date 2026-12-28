<!-- Formulario con el que el operador se conecta a un servidor, en una sesión nueva o en la indicada. -->

<script lang="ts">
    import type { GatewayStore } from './GatewayStore.svelte.ts'

    /** Sin `sessionId` abre una sesión nueva; `address` rellena el campo, p. ej. con el último intento. */
    let { store, sessionId, address = '' }: { store: GatewayStore; sessionId?: string; address?: string } = $props()

    function submit(event: SubmitEvent): void {
        event.preventDefault()
        store.connectServer(address, sessionId)
    }
</script>

<form class="tw:flex tw:flex-wrap tw:items-center tw:gap-2" onsubmit={submit}>
    <input
        class="form-control form-control-sm tw:min-w-0 tw:flex-1"
        bind:value={address}
        required
        autocomplete="off"
        spellcheck="false"
        aria-label="servidor al que conectar"
        placeholder="usuario@host:puerto (22 si no lo pones)"
    />
    <button type="submit" class="btn btn-gw-accent btn-sm">conectar</button>
    {#if !sessionId}
        <!-- Solo en la portada, que es donde se ve la lista de guardados. -->
        <button type="button" class="btn btn-outline-secondary btn-sm" disabled={!address} onclick={() => store.saveServer(address)}>
            guardar
        </button>
    {/if}
</form>
