/**
 * @file Salida reciente de la terminal, para enseñarla a quien abre el panel cuando ya estaba en marcha.
 */

/** Acumula la salida y descarta la más antigua al pasar del límite, cortando siempre en una línea entera. */
export class TerminalHistory {
    static readonly #DEFAULT_LIMIT = 100_000

    readonly #limit: number
    #text = ''

    /** @param limit Caracteres que se guardan como mucho. */
    constructor(limit: number = TerminalHistory.#DEFAULT_LIMIT) {
        this.#limit = limit
    }

    get text(): string {
        return this.#text
    }

    append(chunk: string): void {
        this.#text += chunk
        if (this.#text.length <= this.#limit) {
            return
        }
        const cut = this.#text.slice(-this.#limit)
        const firstNewline = cut.indexOf('\n')
        this.#text = firstNewline === -1 ? cut : cut.slice(firstNewline + 1)
    }
}
