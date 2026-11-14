/**
 * @file Ejecución de los comandos de la IA en la terminal compartida, en cola y con su resultado real.
 */

import crypto from 'node:crypto'
import type { RemoteFiles } from './remote-files.ts'
import type { RunningTask } from './running-task.ts'
import { ShellCommand, type ExecResult, type ShellMode } from './shell-command.ts'
import type { Terminal } from './terminal.ts'

/**
 * Teclea cada comando y espera a que la terminal marque su final, sin cerrarla. Con bash, las marcas
 * son invisibles y el comando se teclea tal cual; en otro shell, se rodea de marcadores visibles. Los
 * comandos van en cola: la terminal es una sola.
 */
export class CommandRunner {
    readonly #terminal: Terminal
    readonly #files: RemoteFiles
    readonly #task: RunningTask
    /** Código de las marcas invisibles de esta conexión. */
    readonly #nonce = crypto.randomBytes(8).toString('hex')
    #mode: ShellMode = 'markers'
    #queue: Promise<unknown>

    /** @param task Ejecución en curso de la conexión, para que el panel pueda cancelar el comando. */
    constructor(terminal: Terminal, files: RemoteFiles, task: RunningTask) {
        this.#terminal = terminal
        this.#files = files
        this.#task = task
        this.#queue = this.#prepare().catch(() => undefined)
    }

    /**
     * Pone el comando en la cola y espera su resultado.
     * @param itemId Acción del panel que lo representa, para que cancelar solo corte este.
     */
    run(command: string, itemId?: string): Promise<ExecResult> {
        const run = this.#queue.then(() => this.#runNow(command, itemId))
        this.#queue = run.catch(() => undefined)
        return run
    }

    /** Prepara la terminal y averigua si el shell admite las marcas invisibles. */
    async #prepare(): Promise<void> {
        this.#mode = await this.#exchange(ShellCommand.setupLine(this.#nonce), (buffer) => ShellCommand.parseSetup(buffer, this.#nonce))
    }

    async #runNow(command: string, itemId?: string): Promise<ExecResult> {
        // Los comandos largos o de varias líneas van como script, así sudo conserva la terminal para la contraseña.
        const typed = ShellCommand.needsScript(command)
            ? ShellCommand.runScriptLine(await this.#files.stageScript(ShellCommand.scriptContent(command)))
            : command
        if (this.#mode === 'hooks') {
            return this.#exchange(typed, (buffer) => ShellCommand.parseHookOutput(buffer, this.#nonce), itemId)
        }
        const marker = `__MCP_DONE_${crypto.randomUUID()}__`
        return this.#exchange(ShellCommand.typedLine(typed, marker), (buffer) => ShellCommand.parseMarkerOutput(buffer, marker), itemId)
    }

    /**
     * Teclea una línea y espera a que lo recibido desde entonces diga que ha terminado.
     * @param parse Devuelve el resultado cuando lo encuentra en lo recibido, o `null` mientras falte.
     * @param itemId Acción del panel que la representa, para que cancelar solo corte esta.
     */
    #exchange<T>(line: string, parse: (buffer: string) => T | null, itemId?: string): Promise<T> {
        if (!this.#terminal.isOpen) {
            return Promise.reject(new Error('La terminal SSH ya no está abierta. Llama a connect_server de nuevo.'))
        }
        return new Promise<T>((resolve, reject) => {
            let buffer = ''
            const stop = () => {
                this.#terminal.off('data', onChunk)
                this.#task.finish()
                this.#terminal.endSudoWait()
            }
            const onChunk = (text: string) => {
                buffer += text
                const result = parse(buffer)
                if (result !== null) {
                    stop()
                    resolve(result)
                }
            }
            this.#task.start(itemId ?? null, (reason) => {
                stop()
                reject(reason)
            })
            this.#terminal.on('data', onChunk)
            // Todo en una sola línea: bash la lee entera antes de ejecutar nada, también con sudo.
            this.#terminal.write(`${line}\n`)
        })
    }
}
