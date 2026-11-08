/**
 * @file Estado visible de una sesión y sus tiempos, calculados a partir de sus pendientes y conexiones.
 */

import { PendingState } from './PendingState.ts'
import type { PendingItem, Session } from './types.ts'

/** Estado de una sesión tal como lo ve el operador. */
export type DerivedStatus = 'running' | 'waiting' | 'connected-idle' | 'idle' | 'closed'

/** Cálculos sobre una sesión que no dependen de ningún componente. */
export class SessionState {
    /**
     * Estado de la sesión. Por orden de prioridad: cerrada, esperando una aprobación, ejecutando algo,
     * con servidor conectado o sin nada.
     */
    static derive(session: Session, items: PendingItem[], connectedSessionIds: ReadonlySet<string>): DerivedStatus {
        if (session.status === 'closed') {
            return 'closed'
        }
        if (items.some((item) => item.status === 'pending')) {
            return 'waiting'
        }
        if (items.some((item) => PendingState.isRunning(item))) {
            return 'running'
        }
        if (connectedSessionIds.has(session.id)) {
            return 'connected-idle'
        }
        return 'idle'
    }

    /** Minutos enteros transcurridos desde un instante, nunca negativos. */
    static minutesSince(timestamp: number): number {
        return Math.max(0, Math.round((Date.now() - timestamp) / 60_000))
    }

    /** Texto con cuándo terminó la sesión o cuánto le queda. */
    static timeInfo(session: Session): string {
        if (session.status === 'closed') {
            const minutes = SessionState.minutesSince(session.closedAt ?? Date.now())
            return minutes < 1 ? 'terminada ahora mismo' : `terminada hace ${minutes} min`
        }
        const minutes = Math.max(0, Math.round((session.expiresAt - Date.now()) / 60_000))
        return `expira en ${minutes} min`
    }
}
