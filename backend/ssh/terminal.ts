/**
 * @file Terminal PTY compartida de una conexión: lo que se teclea, lo que sale, su historial y los avisos de sudo.
 */

import { EventEmitter } from 'node:events'
import { StringDecoder } from 'node:string_decoder'
import type { ClientChannel } from 'ssh2'
import { SudoWatcher } from './sudo-prompt.ts'
import { TerminalHistory } from './terminal-history.ts'

/** Eventos de la terminal. */
export interface TerminalEvents {
    /** Texto ya decodificado, sin caracteres multibyte partidos. */
    data: [string]
    closed: []
    'sudo-prompt': []
    'sudo-answered': []
}

/**
 * Una sola terminal por conexión, compartida entre la IA (`run_command`) y la persona (terminal en
 * vivo del panel). Lo que el gateway no sabe manejar solo (2FA, preguntas del servidor, sudo)
 * aparece aquí y la persona lo responde escribiendo directamente.
 */
export class Terminal extends EventEmitter<TerminalEvents> {
    readonly #channel: ClientChannel
    readonly #history = new TerminalHistory()
    readonly #sudo = new SudoWatcher()
    // Los fragmentos del PTY pueden partir un carácter multibyte (ñ, á); el decodificador guarda los bytes sueltos.
    readonly #stdoutDecoder = new StringDecoder('utf8')
    readonly #stderrDecoder = new StringDecoder('utf8')
    #open = true

    constructor(channel: ClientChannel) {
        super()
        this.#channel = channel
        this.#sudo.on('prompt', () => this.emit('sudo-prompt'))
        this.#sudo.on('answered', () => this.emit('sudo-answered'))
        channel.on('data', (chunk: Buffer) => this.#onOutput(this.#stdoutDecoder.write(chunk)))
        channel.stderr.on('data', (chunk: Buffer) => this.#onOutput(this.#stderrDecoder.write(chunk)))
        channel.on('close', () => {
            this.#open = false
            this.#sudo.reset()
            this.emit('closed')
        })
    }

    get isOpen(): boolean {
        return this.#open
    }

    /** Salida reciente, para quien abre el panel cuando la terminal ya estaba en marcha. */
    get history(): string {
        return this.#history.text
    }

    /** Sudo está esperando la contraseña. */
    get waitingForSudo(): boolean {
        return this.#sudo.waiting
    }

    /** Escribe en la terminal: tanto lo que teclea la persona como los comandos de la IA. */
    write(data: string): void {
        if (!this.#open) {
            return
        }
        this.#channel.write(data)
        this.#sudo.observeInput(data)
    }

    /** Ajusta el PTY al tamaño del xterm del panel; si no, se queda en 80x24 y top, less o nano se ven rotos. */
    resize(cols: number, rows: number): void {
        if (!this.#open || !Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) {
            return
        }
        this.#channel.setWindow(rows, cols, 0, 0)
    }

    /** Da por respondida cualquier contraseña de sudo pendiente, p. ej. al terminar el comando que la pidió. */
    endSudoWait(): void {
        this.#sudo.reset()
    }

    /** Cierra la terminal; su evento `closed` llega cuando el servidor lo confirma. */
    close(): void {
        this.#channel.end()
    }

    #onOutput(text: string): void {
        if (!text) {
            return
        }
        this.#history.append(text)
        this.emit('data', text)
        // Solo se avisa: la contraseña de sudo nunca se intercepta; la persona la escribe en la terminal.
        this.#sudo.observeOutput(text)
    }
}
