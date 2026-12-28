<!-- Vista de gestión: los servidores a mano con el detalle de su clave SSH, para quitarlos o borrarla. -->

<script lang="ts">
    import ConfirmDialog from './ConfirmDialog.svelte'
    import type { GatewayStore } from './GatewayStore.svelte.ts'
    import type { StoredKey } from './types.ts'

    let { store }: { store: GatewayStore } = $props()

    let confirmation: ConfirmDialog
    /** Ficheros de las claves marcadas. */
    let selected: string[] = $state([])
    // Las que siguen existiendo: una clave borrada no debe contar aunque quedara marcada.
    let selectedKeys = $derived(store.saved.keys.filter((key) => selected.includes(key.file)))
    let allSelected = $derived(selectedKeys.length > 0 && selectedKeys.length === store.saved.keys.length)

    // También se leen aquí, porque al recargar la página se entra directamente en esta vista.
    $effect(() => {
        store.loadSaved()
    })

    /** Quita un servidor de los guardados tras confirmarlo. */
    async function removeServer(address: string): Promise<void> {
        const accepted = await confirmation.ask({
            question: '¿Quitar este servidor de los guardados?',
            items: [address],
            detail: 'Su clave SSH, si la tiene, no se borra.',
            action: 'quitar',
        })
        if (accepted) {
            store.removeServer(address)
        }
    }

    /** Borra una o varias claves tras confirmarlo, porque no se pueden recuperar. */
    async function removeKeys(keys: StoredKey[]): Promise<void> {
        const several = keys.length > 1
        const accepted = await confirmation.ask({
            question: several ? `¿Borrar estas ${keys.length} claves?` : '¿Borrar esta clave?',
            items: keys.map((key) => key.server),
            detail: several
                ? 'Se borran de este equipo y no se pueden recuperar. En sus servidores siguen autorizadas, en ~/.ssh/authorized_keys.'
                : 'Se borra de este equipo y no se puede recuperar. En el servidor sigue autorizada, en ~/.ssh/authorized_keys.',
            action: several ? `borrar ${keys.length} claves` : 'borrar clave',
        })
        if (accepted) {
            await store.removeKeys(keys.map((key) => key.file))
            selected = []
        }
    }

    /** Marca todas las claves o, si ya lo están, ninguna. */
    function toggleAll(): void {
        selected = allSelected ? [] : store.saved.keys.map((key) => key.file)
    }
</script>

<button class="btn btn-link tw:mb-2 tw:self-start tw:p-0 tw:text-gw-text-dim tw:no-underline" onclick={() => store.openSession(null)}>
    <i class="fa-solid fa-chevron-left" aria-hidden="true"></i> volver a sesiones
</button>

<div class="tw:mb-2 tw:flex tw:items-baseline tw:justify-between">
    <span class="gw-section-title">servidores y claves ssh</span>
    <span class="tw:text-sm tw:text-gw-text-dim">{store.savedServers.length} · ningún tool de la IA los enseña</span>
</div>

{#if store.saved.keys.length > 0}
    <!-- Siempre a la vista, para que las filas no se muevan al marcar la primera. -->
    <div class="tw:mb-2 tw:flex tw:items-center tw:justify-between tw:px-4">
        <div class="form-check tw:mb-0">
            <input type="checkbox" class="form-check-input" id="all-keys" checked={allSelected} onchange={toggleAll} />
            <label class="form-check-label tw:text-sm tw:text-gw-text-dim" for="all-keys">todas las claves</label>
        </div>
        <button class="btn btn-outline-gw-danger btn-sm" disabled={selectedKeys.length === 0} onclick={() => removeKeys(selectedKeys)}>
            borrar seleccionadas ({selectedKeys.length})
        </button>
    </div>
{/if}

<div class="tw:flex tw:min-h-0 tw:flex-1 tw:flex-col tw:gap-2 tw:overflow-y-auto">
    {#each store.savedServers as { address, saved, key } (address)}
        <div class="gw-panel tw:flex tw:shrink-0 tw:flex-wrap tw:items-center tw:gap-2 tw:px-4 tw:py-2">
            <!-- Sin clave no hay nada que marcar, pero se deja su hueco para alinear las filas. -->
            <div class="tw:w-6">
                {#if key}
                    <input
                        type="checkbox"
                        class="form-check-input"
                        value={key.file}
                        bind:group={selected}
                        aria-label="seleccionar la clave de {address}"
                    />
                {/if}
            </div>
            <div class="tw:min-w-0 tw:flex-1">
                <div class="tw:font-mono tw:text-sm tw:break-words">{address}</div>
                <div class="tw:font-mono tw:text-xs tw:break-all tw:text-gw-text-dim" title={key?.file}>
                    {#if key}
                        clave del {new Date(key.createdAt).toLocaleDateString()} · {key.fingerprint || 'sin clave pública'}
                    {:else}
                        sin clave: pedirá la contraseña
                    {/if}
                </div>
            </div>
            {#if saved}
                <button class="btn btn-outline-secondary btn-sm" onclick={() => removeServer(address)}>quitar</button>
            {/if}
            {#if key}
                <button class="btn btn-outline-gw-danger btn-sm" onclick={() => removeKeys([key])}>borrar clave</button>
            {/if}
        </div>
    {:else}
        <p class="tw:mb-0 tw:text-sm tw:text-gw-text-dim">(ninguno todavía)</p>
    {/each}
</div>

<ConfirmDialog bind:this={confirmation} />
