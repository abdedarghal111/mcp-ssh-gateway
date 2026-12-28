/**
 * @file Conexión a un servidor que inicia la persona desde el panel, sin que la pida la IA.
 */

import type { ApprovalBus } from './approval-bus.ts'
import type { HostCache } from './host-cache.ts'
import { ErrorMessage } from './lib/error-message.ts'
import type { Session } from './session.ts'
import type { HostAddress } from './ssh/known-host.ts'

/**
 * Conecta una sesión por orden del operador. No espera aprobación, porque quien la daría es quien lo
 * pide, pero queda en el panel con su resultado, igual que cualquier otra acción.
 */
export class OperatorConnector {
    readonly #approvals: ApprovalBus
    readonly #hostCache: HostCache

    constructor(approvals: ApprovalBus, hostCache: HostCache) {
        this.#approvals = approvals
        this.#hostCache = hostCache
    }

    /** Conecta y anota cómo acabó. Nunca rechaza: el fallo se ve en la acción del panel. */
    async connect(session: Session, address: HostAddress): Promise<void> {
        session.claimForOperator()
        const host = this.#hostCache.getOrCreate(address)
        const action = this.#approvals.createApproved({
            type: 'connect_server',
            sessionId: session.id,
            tool: 'panel',
            host: host.label,
            detail: `El operador se conecta a ${host.label} desde el panel.`,
            risk: 'medium',
        })
        const endWork = session.beginWork()
        try {
            const connection = await session.connect(host)
            action.attachOutcome({ output: `Conectado a ${connection.hostName}.` })
        } catch (err) {
            action.attachOutcome({ error: ErrorMessage.of(err) })
        } finally {
            endWork()
        }
    }
}
