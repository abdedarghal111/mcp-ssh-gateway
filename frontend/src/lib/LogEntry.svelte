<!--
    Una acción pedida por la IA: qué es y sobre qué, su riesgo, los botones para decidir, cómo acabó y, plegado,
    el resultado real.
-->

<script lang="ts" module>
    import type { PendingItem, PendingType } from './types.ts'

    /** Tipos en los que el riesgo no aporta nada: los pide el propio operador o el gateway, no la IA. */
    const WITHOUT_RISK: readonly PendingType[] = ['ssh_connect', 'install_key']

    /** Tipos cuya salida repite la nota de cómo acabaron, así que no se ofrece desplegarla. */
    const WITHOUT_OUTPUT: readonly PendingType[] = ['ssh_connect', 'disconnect_server', 'close_session', 'apply_file_edit']

    /** Tipos que, mientras esperan, explican en `detail` qué pasará al aprobarlos. */
    const DETAIL_WHILE_PENDING: readonly PendingType[] = ['connect_server', 'ssh_connect']

    /** Nota de cómo acabó una acción que fue bien; los comandos y las lecturas no la necesitan. */
    const DONE_NOTE: Partial<Record<PendingType, string>> = {
        propose_file_edit: 'diff preparado, falta aplicarlo',
        connect_server: 'conectado',
        ssh_connect: 'enviada',
        install_key: 'ya no pedirá la contraseña',
        disconnect_server: 'conexión cerrada',
        close_session: 'sesión cerrada',
    }

    /** Nota de una acción aprobada que falló al ejecutarse. */
    const ERROR_NOTE: Partial<Record<PendingType, string>> = {
        connect_server: 'no se pudo conectar',
        install_key: 'no se pudo instalar',
    }

    /** El verbo de la tarjeta y sobre qué actúa: el comando, el archivo o el servidor. */
    function title(item: PendingItem): { verb: string; target: string } {
        const host = item.host ?? ''
        switch (item.type) {
            case 'run_command':
                return { verb: '$', target: item.detail }
            case 'read_file':
                return { verb: 'leer', target: item.detail }
            case 'propose_file_edit':
                return { verb: 'proponer', target: item.detail }
            case 'apply_file_edit':
                return { verb: 'editar', target: item.detail }
            case 'connect_server':
                return { verb: 'conectar a', target: host }
            case 'disconnect_server':
                return { verb: 'desconectar de', target: host }
            case 'close_session':
                return { verb: 'cerrar la sesión', target: host }
            case 'ssh_connect':
                return { verb: 'contraseña ssh de', target: host }
            case 'install_key': {
                const installed = !!item.outcome && item.outcome.final !== false && !item.outcome.error
                return { verb: installed ? 'clave ssh instalada en' : 'instalar clave ssh en', target: host }
            }
            case 'session_request':
                return { verb: item.status === 'approved' ? 'acceso concedido' : 'pide acceso', target: '' }
            case 'join_session':
                return { verb: item.status === 'approved' ? 'la IA ha entrado en la sesión' : 'pide entrar en la sesión', target: host }
        }
    }

    /** Cómo acabó, con su color, o `null` si fue bien y no hay nada que añadir. */
    function statusNote(item: PendingItem): { text: string; tone: 'dim' | 'warn' | 'danger' } | null {
        if (item.status === 'denied') {
            const text = item.type === 'ssh_connect' ? 'cancelada' : 'denegado'
            return { text: item.denyReason ? `${text}: «${item.denyReason}»` : text, tone: 'danger' }
        }
        if (item.status === 'expired') {
            return { text: 'expiró sin respuesta', tone: 'warn' }
        }
        if (item.risk === 'blocked') {
            return { text: 'bloqueado por política: no se ejecutó', tone: 'danger' }
        }
        if (item.outcome?.error) {
            return { text: ERROR_NOTE[item.type] ?? 'falló al ejecutar', tone: 'danger' }
        }
        const note = DONE_NOTE[item.type]
        return note ? { text: note, tone: 'dim' } : null
    }

    /** Texto del desplegable del resultado real. */
    function outcomeLabel(item: PendingItem): string {
        const outcome = item.outcome
        if (!outcome) {
            return ''
        }
        if (outcome.final === false) {
            return 'en curso'
        }
        if (outcome.error) {
            return 'error'
        }
        if (item.type === 'run_command') {
            return outcome.exitCode !== undefined && outcome.exitCode !== null ? `salida (exit ${outcome.exitCode})` : 'salida'
        }
        return item.type === 'read_file' ? 'contenido' : 'detalles'
    }

    /** Clase de color de una línea de diff. */
    function diffLineClass(line: string): string {
        if (line.startsWith('+')) {
            return 'gw-diff-add'
        }
        if (line.startsWith('-')) {
            return 'gw-diff-del'
        }
        return 'gw-diff-ctx'
    }

    /** Hora local de un instante. */
    function time(timestamp: number): string {
        return new Date(timestamp).toLocaleTimeString()
    }

    const TONE_CLASS ={ dim: 'tw:text-gw-text-dim', warn: 'tw:text-gw-warn', danger: 'tw:text-gw-danger' }
</script>

<script lang="ts">
    import ConfirmDialog from './ConfirmDialog.svelte'
    import RiskBadge from './RiskBadge.svelte'
    import SshPasswordForm from './SshPasswordForm.svelte'
    import { PendingState } from './PendingState.ts'
    import type { GatewayStore } from './GatewayStore.svelte.ts'

    let { store, item }: { store: GatewayStore; item: PendingItem } = $props()

    let isPending = $derived(item.status === 'pending')
    let isRunning = $derived(PendingState.isRunning(item))
    let isCancellable = $derived(PendingState.isCancellable(item))
    let heading = $derived(title(item))
    let note = $derived(isPending || isRunning ? null : statusNote(item))
    let outcomeText = $derived(item.outcome?.error ?? item.outcome?.output ?? '')
    let showOutcome = $derived(!!outcomeText && (!!item.outcome?.error || !WITHOUT_OUTPUT.includes(item.type)))

    let denyReason = $state('')
    let confirmation: ConfirmDialog | undefined = $state()

    /** Deniega con el motivo escrito, que puede ir vacío. */
    function submitDeny(event: SubmitEvent): void {
        event.preventDefault()
        store.deny(item.id, denyReason)
    }

    /** Cancela el comando en curso tras confirmarlo, porque envía Ctrl+C al servidor. */
    async function cancel(): Promise<void> {
        const accepted = await confirmation?.ask({
            question: '¿Cancelar lo que se está ejecutando?',
            detail: 'Se envía Ctrl+C al servidor.',
            action: 'cancelar ejecución',
        })
        if (accepted) {
            store.cancel(item.id)
        }
    }
</script>

<!-- Con altura máxima y su propio scroll, para que un diff largo no aleje los botones. -->
{#snippet diff(text: string)}
    <pre class="gw-panel-soft tw:mt-2 tw:mb-0 tw:max-h-[15vh] tw:lg:max-h-[35vh] tw:overflow-auto tw:p-2 tw:text-sm">{#each text.split('\n') as line}<span
                class={diffLineClass(line)}>{line}
</span>{/each}</pre>
{/snippet}

<!-- Sin marco propio: quien la usa la pone en su recuadro (tarjeta del historial o solicitud pendiente). -->
<div>
    <div class="tw:flex tw:items-baseline tw:gap-2">
        <!-- El nombre real del tool queda en el title: la tarjeta ya dice qué hace con el verbo. -->
        <span class="tw:min-w-0 tw:flex-1 tw:break-words" title="tool MCP: {item.tool}()">
            <span class="gw-log-prompt tw:mr-1">{heading.verb}</span>
            {heading.target}
        </span>
        {#if !WITHOUT_RISK.includes(item.type)}
            <RiskBadge risk={item.risk} />
        {/if}
        <span class="tw:text-sm tw:text-gw-text-dim">{time(item.requestedAt)}</span>
    </div>

    {#if item.type === 'session_request' || item.type === 'join_session'}
        <!-- Lo que escribe la IA va entre comillas y avisado: no es un hecho comprobado. -->
        <div class="tw:mt-1 tw:break-words">para: <span class="tw:text-gw-text-bright">«{item.detail}»</span></div>
        <div class="tw:text-sm tw:text-gw-text-dim">lo dice la IA, sin verificar</div>
    {:else if isPending && DETAIL_WHILE_PENDING.includes(item.type)}
        <div class="tw:mt-1 tw:text-sm tw:text-gw-text-dim">{item.detail}</div>
    {/if}

    <!-- Para decidir hace falta ver el diff; una vez decidido, queda plegado como la salida. -->
    {#if item.diff && isPending}
        {@render diff(item.diff)}
    {:else if item.diff}
        <details class="tw:mt-1">
            <summary class="gw-section-title tw:cursor-pointer">diff</summary>
            {@render diff(item.diff)}
        </details>
    {/if}

    {#if isPending && item.type === 'ssh_connect'}
        <SshPasswordForm {store} {item} />
    {:else if isPending}
        <!-- El motivo está siempre a la vista: denegar sigue siendo un clic y escribirlo es opcional.
             Enter en el campo deniega, porque el campo solo sirve para eso. -->
        <form class="tw:mt-2 tw:flex tw:flex-col tw:gap-2" onsubmit={submitDeny}>
            <input
                class="form-control form-control-sm"
                bind:value={denyReason}
                maxlength="1000"
                autocomplete="off"
                placeholder="motivo para la IA si lo deniegas (opcional)"
            />
            <div class="tw:flex tw:flex-wrap tw:gap-2">
                <button type="button" class="btn btn-gw-accent btn-sm" onclick={() => store.resolve(item.id, 'approve')}>
                    aprobar una vez
                </button>
                {#if item.type === 'run_command'}
                    <button type="button" class="btn btn-outline-secondary btn-sm" onclick={() => store.resolve(item.id, 'approve-always')}>
                        aprobar siempre (esta sesión)
                    </button>
                {/if}
                <button type="submit" class="btn btn-outline-gw-danger btn-sm">denegar</button>
            </div>
        </form>
    {:else if isRunning}
        <div class="tw:mt-1 tw:flex tw:flex-wrap tw:items-center tw:gap-2">
            <div class="tw:text-sm tw:text-gw-accent">● ejecutando<span class="gw-cursor-blink">&nbsp;</span></div>
            {#if isCancellable}
                <!-- A la derecha y con confirmación: al aprobar, esta fila sustituye a la de «aprobar» y un doble clic
                     caería justo en «cancelar». -->
                <button class="btn btn-outline-gw-danger btn-sm tw:ml-auto" onclick={cancel}>cancelar</button>
                <ConfirmDialog bind:this={confirmation} />
            {/if}
        </div>
    {:else if note}
        <div class={['tw:mt-1 tw:text-sm', TONE_CLASS[note.tone]]}>{note.text}</div>
    {/if}

    {#if item.outcome?.error && /Channel open failure/i.test(item.outcome.error)}
        <div class="tw:mt-1 tw:text-sm tw:text-gw-warn">
            el servidor ha rechazado abrir otro canal SSH (límite MaxSessions): desconecta y vuelve a conectar
        </div>
    {/if}

    <!-- El resultado real va plegado: la tarjeta enseña qué se hizo y cómo acabó; el texto, solo si se despliega. -->
    {#if showOutcome && item.risk !== 'blocked'}
        <details class="tw:mt-1">
            <summary class={['gw-section-title tw:cursor-pointer', PendingState.isFailure(item) && 'tw:text-gw-danger']}>
                {outcomeLabel(item)}
            </summary>
            <pre class={['gw-log-output', item.outcome?.error && 'gw-log-error']}>{outcomeText}</pre>
        </details>
    {/if}
</div>
