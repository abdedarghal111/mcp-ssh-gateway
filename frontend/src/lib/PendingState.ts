/**
 * @file Estado de ejecución de un pendiente: si sigue en marcha y si se puede cancelar.
 */

import type { PendingItem, PendingType } from './types.ts'

/** Reglas sobre la ejecución de un pendiente, a partir de su decisión y su resultado. */
export class PendingState {
    /**
     * Tipos que ejecutan algo de verdad en el servidor. Un `session_request` aprobado no deja nada en marcha;
     * un `run_command` aprobado sin resultado, sí.
     */
    static readonly #EXECUTABLE: readonly PendingType[] = [
        'connect_server',
        'disconnect_server',
        'close_session',
        'run_command',
        'read_file',
        'propose_file_edit',
        'apply_file_edit',
        'install_key',
    ]

    /** Tipos que lanzan un comando en el servidor y se pueden cortar a mano, ya que no hay tiempo límite. */
    static readonly #CANCELLABLE: readonly PendingType[] = ['run_command', 'install_key']

    /**
     * Indica si el pendiente está aprobado y sigue ejecutándose. Un resultado con `final: false` es solo un aviso
     * de progreso, así que sigue en marcha hasta que llegue uno final.
     */
    static isRunning(item: PendingItem): boolean {
        if (item.status !== 'approved' || !PendingState.#EXECUTABLE.includes(item.type)) {
            return false
        }
        return !item.outcome || item.outcome.final === false
    }

    /** Indica si el pendiente acabó mal: denegado, bloqueado, con error o con un código de salida distinto de 0. */
    static isFailure(item: PendingItem): boolean {
        const outcome = item.outcome
        return item.status === 'denied' || !!outcome?.error || (outcome?.final !== false && !!outcome?.exitCode)
    }

    /** Indica si el pendiente está en marcha y el operador lo puede cancelar. */
    static isCancellable(item: PendingItem): boolean {
        return PendingState.isRunning(item) && PendingState.#CANCELLABLE.includes(item.type)
    }
}
