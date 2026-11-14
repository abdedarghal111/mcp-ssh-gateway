/**
 * @file Vista xterm de una terminal en vivo: la pinta con los colores del tema y se ajusta al tamaño de su caja.
 */

import { Terminal, type ITheme } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import type { TerminalFeed } from './TerminalFeed.svelte.ts'

/** Une un xterm con la terminal de una sesión mientras la caja siga en pantalla. */
export class XtermView {
    /** Secuencia que deja la terminal como nueva, sin pantalla ni historial de desplazamiento. */
    static readonly #FULL_RESET = '\x1bc'

    readonly #terminal: Terminal
    readonly #observer: ResizeObserver
    readonly #detach: () => void

    /** Abre xterm dentro de la caja y lo engancha a la terminal de la sesión. */
    constructor(container: HTMLElement, feed: TerminalFeed) {
        this.#terminal = new Terminal({
            convertEol: true,
            fontFamily: XtermView.#themeVar('--gw-mono'),
            fontSize: 13,
            theme: XtermView.#theme(),
        })
        const fitAddon = new FitAddon()
        this.#terminal.loadAddon(fitAddon)
        this.#terminal.open(container)

        // El PTY remoto tiene que conocer el tamaño real (si no, se queda en 80x24): se avisa al abrir y en cada ajuste.
        this.#terminal.onResize(({ cols, rows }) => feed.resize(cols, rows))
        fitAddon.fit()
        feed.resize(this.#terminal.cols, this.#terminal.rows)

        this.#terminal.onData((data) => feed.input(data))
        this.#detach = feed.attach({
            write: (chunk) => this.#terminal.write(chunk),
            // El borrado (`ESC c`) va en la misma cola que los trozos en vivo: `reset()` borraría al momento
            // y los trozos aún en cola se pintarían después, repetidos con el historial.
            replace: (history) => this.#terminal.write(`${XtermView.#FULL_RESET}${history}`),
        })

        this.#observer = new ResizeObserver(() => fitAddon.fit())
        this.#observer.observe(container)
    }

    /** Suelta la terminal y libera xterm. */
    dispose(): void {
        this.#observer.disconnect()
        this.#detach()
        this.#terminal.dispose()
    }

    /** Valor de una variable del tema, para que xterm use los mismos colores que el resto del panel. */
    static #themeVar(name: string): string {
        return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    }

    static #theme(): ITheme {
        return {
            background: XtermView.#themeVar('--gw-log-bg'),
            foreground: XtermView.#themeVar('--gw-text'),
            cursor: XtermView.#themeVar('--gw-accent'),
        }
    }
}
