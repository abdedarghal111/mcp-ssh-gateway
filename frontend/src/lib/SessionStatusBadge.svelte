<!-- Insignia con el estado visible de una sesión. -->

<script lang="ts" module>
    import type { DerivedStatus } from './SessionState.ts'

    const LABEL: Record<DerivedStatus, string> = {
        running: '● ejecutando',
        waiting: '◐ esperando tu aprobación',
        'connected-idle': '◇ servidor conectado, sin nada',
        idle: '○ sin nada',
        closed: '○ cerrada',
    }

    const CLASS: Record<DerivedStatus, string> = {
        running: 'badge-status-running',
        waiting: 'badge-status-waiting',
        'connected-idle': 'badge-status-idle',
        idle: 'badge-status-idle',
        closed: 'badge-status-closed',
    }
</script>

<script lang="ts">
    let { status }: { status: DerivedStatus } = $props()
</script>

<span class="badge {CLASS[status]}">{LABEL[status]}</span>
