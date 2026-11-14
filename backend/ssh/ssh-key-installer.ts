/**
 * @file Generación de una clave SSH propia y su instalación en el servidor, para no volver a pedir la contraseña.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { ApprovalBus } from '../approval-bus.ts'
import { ErrorMessage } from '../lib/error-message.ts'
import type { KnownHost } from './known-host.ts'
import type { RunningTask } from './running-task.ts'
import { SshLink } from './ssh-link.ts'

/**
 * Instala una clave cuando la persona marca «guardar clave» en el formulario de la contraseña.
 * Por eso se aprueba sola, pero como modifica el servidor (`authorized_keys`) se registra en el
 * panel con los comandos reales, igual que cualquier otra acción.
 */
export class SshKeyInstaller {
    readonly #approvals: ApprovalBus
    readonly #keysDir: string

    /** @param keysDir Carpeta de las claves generadas; vive en `data/` porque las genera el gateway. */
    constructor(approvals: ApprovalBus, keysDir: string) {
        this.#approvals = approvals
        this.#keysDir = keysDir
    }

    /**
     * Genera la clave en local, la añade a `authorized_keys` del servidor y la guarda en el servidor recordado.
     * @param task Ejecución en curso de la conexión, para poder cancelar la instalación desde el panel.
     */
    async install(sessionId: string, host: KnownHost, password: string, task: RunningTask): Promise<void> {
        mkdirSync(this.#keysDir, { recursive: true })
        const keyPath = path.join(this.#keysDir, `${SshKeyInstaller.#sanitize(host.label)}.key`)
        const keygenCommand = `ssh-keygen -t ed25519 -f ${keyPath} -N "" -C mcp-gateway`

        const action = this.#approvals.createApproved({
            type: 'install_key',
            sessionId,
            tool: 'install_key',
            host: host.label,
            detail: 'El operador pidió guardar una clave nueva para no tener que escribir la contraseña otra vez. Se genera localmente y se instala en el servidor.',
            risk: 'medium',
        })

        try {
            action.attachOutcome({ output: `$ ${keygenCommand}`, final: false })

            // «y» por la entrada estándar: si la clave ya existe de un intento anterior, ssh-keygen pregunta
            // si sobrescribirla y, sin respuesta, se quedaría esperando para siempre.
            execFileSync('ssh-keygen', ['-t', 'ed25519', '-f', keyPath, '-N', '', '-C', 'mcp-gateway'], {
                input: 'y\n',
                stdio: ['pipe', 'ignore', 'ignore'],
            })
            const publicKey = readFileSync(`${keyPath}.pub`, 'utf8').trim()
            const remoteCommand = `mkdir -p ~/.ssh && chmod 700 ~/.ssh && grep -qxF "${publicKey}" ~/.ssh/authorized_keys 2>/dev/null || printf '%s\\n' "${publicKey}" >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys`
            const steps = `$ ${keygenCommand}\n(clave local generada en "${keyPath}")\n\n$ ${remoteCommand}`

            action.attachOutcome({ output: `${steps}\n(ejecutando en ${host.username}@${host.host}...)`, final: false })
            await SshKeyInstaller.#runRemote(host, password, remoteCommand, action.id, task)
            host.setPrivateKey(keyPath)
            action.attachOutcome({ output: `${steps}\n(exit 0: clave instalada, la próxima conexión ya no pedirá contraseña)` })
        } catch (err) {
            action.attachOutcome({ error: ErrorMessage.of(err) })
            throw err
        }
    }

    /** Ejecuta el comando en una conexión aparte, cancelable desde el panel. */
    static async #runRemote(host: KnownHost, password: string, command: string, itemId: string, task: RunningTask): Promise<void> {
        const link = await SshLink.open(host, { password })
        try {
            const result = await new Promise<{ output: string; exitCode: number | null }>((resolve, reject) => {
                task.start(itemId, (reason) => {
                    link.close()
                    reject(reason)
                })
                link.exec(command).then(resolve, reject)
            })
            if (result.exitCode !== 0) {
                // Con la salida real, la persona ve por qué falló.
                const detail = result.output.trim() ? `: ${result.output.trim()}` : ''
                throw new Error(`la instalación de la clave terminó con código ${result.exitCode}${detail}`)
            }
        } finally {
            task.finish()
            link.close()
        }
    }

    static #sanitize(text: string): string {
        return text.replace(/[^a-zA-Z0-9._-]/g, '_')
    }
}
