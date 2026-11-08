<!-- Formulario de la contraseña SSH que pide un pendiente ssh_connect. La contraseña va al backend, nunca a la IA. -->

<script lang="ts">
    import type { GatewayStore } from './GatewayStore.svelte.ts'
    import type { PendingItem } from './types.ts'

    let { store, item }: { store: GatewayStore; item: PendingItem } = $props()

    let password = $state('')
    let saveKey = $state(false)

    /** Envía la contraseña y vacía el campo. */
    function submit(event: SubmitEvent): void {
        event.preventDefault()
        if (!password) {
            return
        }
        store.sendSshPassword(item.id, password, saveKey)
        password = ''
    }
</script>

<form class="tw:mt-2 tw:flex tw:max-w-[420px] tw:flex-col tw:gap-2" onsubmit={submit}>
    <label class="tw:text-sm tw:text-gw-text-dim">
        contraseña de {item.host}:
        <input
            type="password"
            class="form-control form-control-sm tw:mt-1"
            bind:value={password}
            autocomplete="off"
            placeholder="••••••••"
        />
    </label>
    <div class="form-check">
        <input type="checkbox" class="form-check-input" id="savekey-{item.id}" bind:checked={saveKey} />
        <label class="form-check-label tw:text-sm tw:text-gw-text-dim" for="savekey-{item.id}">
            generar y guardar una clave para no pedirla de nuevo
        </label>
    </div>
    <div class="tw:flex tw:gap-2">
        <button type="submit" class="btn btn-gw-accent btn-sm">conectar</button>
        <button type="button" class="btn btn-outline-gw-danger btn-sm" onclick={() => store.resolve(item.id, 'deny')}>
            cancelar
        </button>
    </div>
    <p class="tw:mb-0 tw:text-sm tw:italic tw:text-gw-text-dim">esta contraseña va directamente al backend: la IA nunca la ve</p>
</form>
