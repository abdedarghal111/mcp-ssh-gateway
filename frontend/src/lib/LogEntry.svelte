<!-- Una acción pedida por la IA: qué es, su riesgo, los botones para decidir y el resultado real. -->

<script lang="ts" module>
    import type { PendingType } from './types.ts'

    /**
     * La intención en lenguaje claro, para entender de un vistazo qué pasa. El nombre real del tool MCP se muestra
     * siempre al lado: quien administra el servidor tiene que ver exactamente qué se ejecuta por debajo.
     */
    const INTENT_LABEL: Record<PendingType, string> = {
        session_request: 'Solicitud de acceso a una sesión nueva',
        connect_server: 'Conectar al servidor remoto',
        disconnect_server: 'Desconectar del servidor remoto',
        run_command: 'Ejecutar un comando',
        apply_file_edit: 'Aplicar una edición de archivo',
        ssh_connect: 'Autenticación SSH manual requerida',
        read_file: 'Leer un archivo',
        propose_file_edit: 'Proponer una edición de archivo',
        install_key: 'Generar e instalar una clave SSH nueva en el servidor',
    }

    /** Qué es el texto `detail` de cada tipo. */
    const DETAIL_LABEL: Record<PendingType, string> = {
        session_request: 'mensaje de la IA (sin verificar)',
        connect_server: 'estado',
        disconnect_server: 'estado',
        run_command: 'comando',
        apply_file_edit: 'archivo',
        ssh_connect: 'motivo',
        read_file: 'archivo',
        propose_file_edit: 'archivo',
        install_key: 'estado',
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
</script>

<script lang="ts">
    import RiskBadge from './RiskBadge.svelte'
    import SshPasswordForm from './SshPasswordForm.svelte'
    import { PendingState } from './PendingState.ts'
    import type { GatewayStore } from './GatewayStore.svelte.ts'
    import type { PendingItem } from './types.ts'

    let { store, item }: { store: GatewayStore; item: PendingItem } = $props()

    let isRunning = $derived(PendingState.isRunning(item))
    let isCancellable = $derived(PendingState.isCancellable(item))
    let outcomeTitle = $derived.by(() => {
        const outcome = item.outcome
        if (!outcome) {
            return ''
        }
        const title = outcome.final === false ? 'en curso' : 'resultado real'
        const exit = outcome.exitCode !== undefined && outcome.exitCode !== null ? ` (exit ${outcome.exitCode})` : ''
        return `${title}${exit}:`
    })

    /** Cancela el comando en curso tras confirmarlo, porque envía Ctrl+C al servidor. */
    function cancel(): void {
        if (confirm('¿Cancelar este comando? Se envía Ctrl+C al servidor.')) {
            store.cancel(item.id)
        }
    }
</script>

<div class="tw:mb-4 tw:border-l-2 tw:border-gw-border tw:pl-4 tw:last:mb-0">
    <div class="tw:flex tw:flex-wrap tw:items-baseline tw:gap-2">
        <span class="gw-log-prompt">$</span>
        <span class="tw:font-bold">{INTENT_LABEL[item.type]}</span>
        <span class="gw-host-tag" title="nombre real del tool MCP invocado">{item.tool}()</span>
        {#if item.host}
            <span class="gw-host-tag">@{item.host}</span>
        {/if}
        <RiskBadge risk={item.risk} />
        <span class="tw:ml-auto tw:text-sm tw:text-gw-text-dim">{time(item.requestedAt)}</span>
    </div>

    <div class="gw-section-title tw:mt-1">{DETAIL_LABEL[item.type]}:</div>
    <div class="tw:break-words">{item.detail}</div>

    {#if item.diff}
        <pre class="gw-panel-soft tw:mt-2 tw:mb-0 tw:overflow-auto tw:p-2 tw:text-sm">{#each item.diff.split('\n') as line}<span
                    class={diffLineClass(line)}>{line}
</span>{/each}</pre>
    {/if}

    {#if item.status === 'pending' && item.type === 'ssh_connect'}
        <SshPasswordForm {store} {item} />
    {:else if item.status === 'pending'}
        <div class="tw:mt-2 tw:flex tw:flex-wrap tw:gap-2">
            <button class="btn btn-gw-accent btn-sm" onclick={() => store.resolve(item.id, 'approve')}>aprobar una vez</button>
            {#if item.type === 'run_command'}
                <button class="btn btn-outline-secondary btn-sm" onclick={() => store.resolve(item.id, 'approve-always')}>
                    aprobar siempre (esta sesión)
                </button>
            {/if}
            <button class="btn btn-outline-gw-danger btn-sm" onclick={() => store.resolve(item.id, 'deny')}>denegar</button>
        </div>
    {:else if isRunning}
        <div class="tw:mt-2 tw:flex tw:flex-wrap tw:items-center tw:gap-2">
            <div class="gw-log-note">ejecutando<span class="gw-cursor-blink">&nbsp;</span></div>
            {#if isCancellable}
                <!-- A la derecha y con confirmación: al aprobar, esta fila sustituye a la de «aprobar» y un doble clic
                     caería justo en «cancelar». -->
                <button class="btn btn-outline-gw-danger btn-sm tw:ml-auto" onclick={cancel}>cancelar</button>
            {/if}
        </div>
    {:else}
        <div class={['tw:mt-2 tw:text-sm', item.status === 'approved' && 'tw:text-gw-text-dim']}>
            {#if item.status === 'denied'}
                <span class="tw:text-gw-danger">denegado</span>
            {:else if item.status === 'expired'}
                <span class="tw:text-gw-warn">expiró sin respuesta</span>
            {:else if item.outcome?.error}
                <!-- Aprobado, pero falló al ejecutarse: «aprobado» sin más confundiría. -->
                aprobado · <span class="tw:text-gw-danger">falló al ejecutar</span>
            {:else}
                aprobado
            {/if}
        </div>
    {/if}

    {#if item.outcome}
        <div class="gw-section-title tw:mt-2">{outcomeTitle}</div>
        {#if item.outcome.error}
            {#if /Channel open failure/i.test(item.outcome.error)}
                <div class="tw:text-sm tw:text-gw-warn">
                    el servidor ha rechazado abrir otro canal SSH (límite MaxSessions): desconecta y vuelve a conectar
                </div>
            {/if}
            <pre class="gw-log-output gw-log-error">{item.outcome.error}</pre>
        {:else if item.outcome.output}
            <pre class="gw-log-output">{item.outcome.output}</pre>
        {/if}
    {/if}
</div>
