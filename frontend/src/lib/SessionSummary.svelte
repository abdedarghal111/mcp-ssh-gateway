<!-- Resumen de una sesión: su estado, su servidor y el motivo que dio la IA. -->

<script lang="ts">
    import SessionStatusBadge from './SessionStatusBadge.svelte'
    import type { DerivedStatus } from './SessionState.ts'
    import type { Session } from './types.ts'

    let { session, status }: { session: Session; status: DerivedStatus } = $props()
</script>

<div class="tw:grow">
    <div class="tw:mb-1 tw:flex tw:flex-wrap tw:items-center tw:gap-2">
        <SessionStatusBadge {status} />
        {#if session.host}
            <span class="gw-host-tag">@{session.host}</span>
        {:else}
            <span class="tw:text-sm tw:italic tw:text-gw-text-dim">todavía sin servidor elegido</span>
        {/if}
    </div>
    <div>{session.reason}</div>
</div>
