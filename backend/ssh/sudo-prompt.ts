/**
 * @file Detección de las peticiones de contraseña de `sudo` en la terminal y seguimiento de si siguen sin responder.
 */

import { EventEmitter } from 'node:events'

/** Reconoce el prompt de `sudo` para avisar a la persona; la contraseña nunca se intercepta. */
export class SudoPrompt {
    static readonly #PATTERNS = [/\[sudo\] password for .+:/, /^Password:\s*$/m]

    /** Indica si el fragmento de salida contiene una petición de contraseña. */
    static detect(chunk: string): boolean {
        return SudoPrompt.#PATTERNS.some((pattern) => pattern.test(chunk))
    }
}

/** Eventos del vigilante. */
export interface SudoWatcherEvents {
    /** Sudo pide la contraseña y espera a que la persona la escriba. */
    prompt: []
    /** Ya no hay ninguna contraseña de sudo esperando. */
    answered: []
}

/**
 * Sigue la salida y la entrada de una terminal para saber si sudo espera la contraseña. Un prompt
 * repetido (contraseña errónea) vuelve a avisar, pero no más de una vez cada pocos segundos.
 */
export class SudoWatcher extends EventEmitter<SudoWatcherEvents> {
    static readonly #WARNING_COOLDOWN_MS = 5_000

    #waiting = false
    #recentlyWarned = false

    get waiting(): boolean {
        return this.#waiting
    }

    /** Revisa lo que ha escrito el servidor. */
    observeOutput(text: string): void {
        if (SudoPrompt.detect(text)) {
            this.#setWaiting(true)
        }
    }

    /** Revisa lo que se ha tecleado: con Intro (o Ctrl+C) la contraseña ya está respondida, bien o mal. */
    observeInput(data: string): void {
        if (/[\r\n\x03]/.test(data)) {
            this.#setWaiting(false)
        }
    }

    /** Da por terminada cualquier espera, p. ej. al acabar el comando o cerrarse la terminal. */
    reset(): void {
        this.#setWaiting(false)
    }

    #setWaiting(waiting: boolean): void {
        if (waiting === this.#waiting) {
            if (waiting && !this.#recentlyWarned) {
                this.#warn()
            }
            return
        }
        this.#waiting = waiting
        if (waiting) {
            this.#warn()
        } else {
            this.emit('answered')
        }
    }

    #warn(): void {
        this.#recentlyWarned = true
        this.emit('prompt')
        setTimeout(() => {
            this.#recentlyWarned = false
        }, SudoWatcher.#WARNING_COOLDOWN_MS).unref()
    }
}
