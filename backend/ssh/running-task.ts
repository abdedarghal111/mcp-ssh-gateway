/**
 * @file La ejecución en curso de una conexión SSH y su cancelación manual desde el panel.
 *
 * Ninguna ejecución tiene tiempo límite: cuánto tarda un comando es demasiado relativo para
 * adivinarlo (un `apt upgrade` no es un `ls`). Si hace falta cortarla, la persona la cancela.
 */

/** Error con el que termina una ejecución cancelada por la persona. */
export class CancelledByOperatorError extends Error {
    constructor() {
        super('El operador canceló esta ejecución desde el panel (se mandó Ctrl+C).')
        this.name = 'CancelledByOperatorError'
    }
}

/** Lo que se está ejecutando ahora en una conexión (como mucho una cosa) y cómo cortarlo. */
export class RunningTask {
    #itemId: string | null = null
    #cancel: ((reason: Error) => void) | null = null

    /**
     * Registra la ejecución que empieza.
     * @param itemId Fila del panel que la representa, para que cancelar una fila antigua no corte otra.
     * @param cancel Corta la ejecución con el error indicado.
     */
    start(itemId: string | null, cancel: (reason: Error) => void): void {
        this.#itemId = itemId
        this.#cancel = cancel
    }

    /** Olvida la ejecución, que ya ha terminado. */
    finish(): void {
        this.#itemId = null
        this.#cancel = null
    }

    /** Indica si hay algo en curso que se pueda cancelar desde esa fila del panel. */
    isCancellable(itemId?: string): boolean {
        if (!this.#cancel) {
            return false
        }
        if (itemId && this.#itemId && itemId !== this.#itemId) {
            return false
        }
        return true
    }

    /** Corta la ejecución en curso, si la hay, con el error indicado. */
    abort(reason: Error = new CancelledByOperatorError()): void {
        const cancel = this.#cancel
        this.finish()
        cancel?.(reason)
    }
}
