<!--
    Confirmación de una acción delicada, con el aspecto del panel en lugar del aviso del navegador. Se usa con
    `bind:this` y `await dialog.ask(…)`.
-->

<script lang="ts" module>
    /** Qué se pregunta. */
    export interface Confirmation {
        question: string
        /** Consecuencias que hay que saber antes de aceptar. */
        detail: string
        /** Texto del botón que acepta. */
        action: string
        /** Sobre qué se actúa, si son varias cosas o conviene verlas. */
        items?: string[]
    }
</script>

<script lang="ts">
    import { tick } from 'svelte'

    let dialog: HTMLDialogElement
    let current: Confirmation | null = $state(null)
    let settle: ((accepted: boolean) => void) | null = null

    /** Muestra la pregunta y espera la respuesta; Esc y «volver» son un no. */
    export async function ask(confirmation: Confirmation): Promise<boolean> {
        current = confirmation
        // Al abrirse, el foco va al primer botón: ya tiene que estar pintado.
        await tick()
        dialog.returnValue = ''
        dialog.showModal()
        return new Promise((resolve) => {
            settle = resolve
        })
    }
</script>

<dialog
    class="gw-panel tw:max-h-[80dvh] tw:w-[min(480px,92vw)] tw:p-4 tw:text-gw-text tw:backdrop:bg-gw-bg/80"
    aria-label={current?.question}
    bind:this={dialog}
    onclose={() => settle?.(dialog.returnValue === 'accept')}
>
    {#if current}
        <form method="dialog">
            <p class="tw:mb-2 tw:font-bold tw:text-gw-text-bright">{current.question}</p>
            {#if current.items}
                <ul class="gw-panel-soft tw:mb-2 tw:max-h-[35dvh] tw:list-none tw:overflow-y-auto tw:px-3 tw:py-2 tw:font-mono tw:text-sm">
                    {#each current.items as item (item)}
                        <li class="tw:break-words">{item}</li>
                    {/each}
                </ul>
            {/if}
            <p class="tw:mb-3 tw:text-sm tw:text-gw-text-dim">{current.detail}</p>
            <div class="tw:flex tw:justify-end tw:gap-2">
                <!-- El primero recibe el foco: un Intro sin querer cancela. -->
                <button class="btn btn-outline-secondary btn-sm" value="cancel">volver</button>
                <button class="btn btn-outline-gw-danger btn-sm" value="accept">{current.action}</button>
            </div>
        </form>
    {/if}
</dialog>
