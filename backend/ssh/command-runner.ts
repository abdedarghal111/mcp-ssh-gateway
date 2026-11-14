/**
 * @file Ejecución de los comandos de la IA en la terminal compartida, en cola y con su resultado real.
 */

import crypto from 'node:crypto'
import type { RemoteFiles } from './remote-files.ts'
import type { RunningTask } from './running-task.ts'
import { ShellCommand, type ExecResult } from './shell-command.ts'
import type { Terminal } from './terminal.ts'

/**
 * Teclea cada comando seguido de un marcador único y espera a que el marcador aparezca en la
 * terminal, sin cerrarla. Los comandos van en cola: la terminal es una sola.
 */
export class CommandRunner {
    /** Sin paginador: `less` dejaría la terminal esperando teclas y el comando no terminaría nunca. */
    static readonly #SHELL_SETUP = 'export PAGER=cat GIT_PAGER=cat SYSTEMD_PAGER=cat MANPAGER=cat'

    readonly #terminal: Terminal
    readonly #files: RemoteFiles
    readonly #task: RunningTask
    #queue: Promise<unknown>

    /** @param task Ejecución en curso de la conexión, para que el panel pueda cancelar el comando. */
    constructor(terminal: Terminal, files: RemoteFiles, task: RunningTask) {
        this.#terminal = terminal
        this.#files = files
        this.#task = task
        this.#queue = this.#runNow(CommandRunner.#SHELL_SETUP).catch(() => undefined)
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

    async #runNow(command: string, itemId?: string): Promise<ExecResult> {
        if (!this.#terminal.isOpen) {
            throw new Error('La terminal SSH ya no está abierta. Llama a connect_server de nuevo.')
        }
        const marker = `__MCP_DONE_${crypto.randomUUID()}__`
        // Los comandos largos o de varias líneas van como script, así sudo conserva la terminal para la contraseña.
        const typed = ShellCommand.needsScript(command)
            ? ShellCommand.runScriptLine(await this.#files.stageScript(ShellCommand.scriptContent(command)))
            : command

        return new Promise<ExecResult>((resolve, reject) => {
            let buffer = ''
            const stop = () => {
                this.#terminal.off('data', onChunk)
                this.#task.finish()
                this.#terminal.endSudoWait()
            }
            const onChunk = (text: string) => {
                buffer += text
                const result = ShellCommand.parseMarkerOutput(buffer, marker)
                if (result) {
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
            this.#terminal.write(`${ShellCommand.typedLine(typed, marker)}\n`)
        })
    }
}
