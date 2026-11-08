<!-- Insignia con el nivel de riesgo de una acción. -->

<script lang="ts" module>
    import type { RiskLevel } from './types.ts'

    const LABEL: Record<RiskLevel, string> = {
        blocked: 'bloqueado',
        high: 'alto riesgo',
        medium: 'riesgo medio',
        low: 'bajo riesgo',
    }

    const CLASS: Record<RiskLevel, string> = {
        blocked: 'badge-risk-blocked',
        high: 'badge-risk-high',
        medium: 'badge-risk-medium',
        low: 'badge-risk-low',
    }
</script>

<script lang="ts">
    let { risk }: { risk: RiskLevel } = $props()
</script>

<span class="badge {CLASS[risk]}">{LABEL[risk]}</span>
