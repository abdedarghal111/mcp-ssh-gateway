<!-- Formulario de la contraseña SSH que pide un pendiente ssh_connect. La contraseña va al backend, nunca a la IA. -->

<script lang="ts">
    import type { GatewayStore } from './GatewayStore.svelte.ts'
    import type { PendingItem } from './types.ts'

    let { store, item }: { store: GatewayStore; item: PendingItem } = $props()

    let password = $state('')
    let saveKey = $state(false)
    let visible = $state(false)

    /** Envía la contraseña, vacía el campo y lo vuelve a tapar. */
    function submit(event: SubmitEvent): void {
        event.preventDefault()
        if (!password) {
            return
        }
        store.sendSshPassword(item.id, password, saveKey)
        password = ''
        visible = false
    }
</script>

<form class="tw:mt-2 tw:flex tw:max-w-[420px] tw:flex-col tw:gap-2" onsubmit={submit}>
    <label class="tw:text-sm tw:text-gw-text-dim" for="password-{item.id}">contraseña de {item.host}:</label>
    <div class="input-group input-group-sm">
        <!-- Sin corrector: con la contraseña a la vista, el navegador podría enviarla a revisar. -->
        <input
            type={visible ? 'text' : 'password'}
            class="form-control"
            id="password-{item.id}"
            bind:value={password}
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder="••••••••"
        />
        <button
            type="button"
            class="btn btn-outline-secondary"
            aria-label={visible ? 'tapar la contraseña' : 'ver la contraseña'}
            title={visible ? 'tapar la contraseña' : 'ver la contraseña'}
            onclick={() => (visible = !visible)}
        >
            <i class={['fa-solid', visible ? 'fa-eye-slash' : 'fa-eye']} aria-hidden="true"></i>
        </button>
    </div>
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
