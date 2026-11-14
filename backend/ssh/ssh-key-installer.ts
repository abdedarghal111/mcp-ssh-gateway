/**
 * @file Generación de una clave SSH propia y su instalación en el servidor, para no volver a pedir la contraseña.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { ApprovalBus } from '../approval-bus.ts'
import { HostCache, type HostProfile } from '../host-cache.ts'
import { ErrorMessage } from '../lib/error-message.ts'
import type { HostKeyVerifier } from './host-key-verifier.ts'
import type { RunningTask } from './running-task.ts'
import { SshClient } from './ssh-client.ts'

/**
 * Instala una clave cuando la persona marca «guardar clave» en el formulario de la contraseña.
 * Por eso se aprueba sola, pero como modifica el servidor (`authorized_keys`) se registra en el
 * panel con los comandos reales, igual que cualquier otra acción.
 */
export class SshKeyInstaller {
    readonly #approvals: ApprovalBus
    readonly #hostCache: HostCache
    readonly #keysDir: string
    readonly #verifier: HostKeyVerifier

    /** @param keysDir Carpeta de las claves generadas; vive en `data/` porque las genera el gateway. */
    constructor(approvals: ApprovalBus, hostCache: HostCache, keysDir: string, verifier: HostKeyVerifier) {
        this.#approvals = approvals
        this.#hostCache = hostCache
        this.#keysDir = keysDir
        this.#verifier = verifier
    }

    /**
     * Genera la clave en local, la añade a `authorized_keys` del servidor y la guarda en la caché.
     * @param task Ejecución en curso de la conexión, para poder cancelar la instalación desde el panel.
     */
    async install(sessionId: string, profile: HostProfile, password: string, task: RunningTask): Promise<void> {
        mkdirSync(this.#keysDir, { recursive: true })
        const label = HostCache.label(profile)
        const keyPath = path.join(this.#keysDir, `${SshKeyInstaller.#sanitize(label)}.key`)
        const keygenCommand = `ssh-keygen -t ed25519 -f ${keyPath} -N "" -C mcp-gateway`

        const item = this.#approvals.createApproved({
            type: 'install_key',
            sessionId,
            tool: 'install_key',
            host: label,
            detail: 'El operador pidió guardar una clave nueva para no tener que escribir la contraseña otra vez. Se genera localmente y se instala en el servidor.',
            risk: 'medium',
        })

        try {
            this.#approvals.attachOutcome(item.id, { output: `$ ${keygenCommand}`, final: false })

            // «y» por la entrada estándar: si la clave ya existe de un intento anterior, ssh-keygen pregunta
            // si sobrescribirla y, sin respuesta, se quedaría esperando para siempre.
            execFileSync('ssh-keygen', ['-t', 'ed25519', '-f', keyPath, '-N', '', '-C', 'mcp-gateway'], {
                input: 'y\n',
                stdio: ['pipe', 'ignore', 'ignore'],
            })
            const publicKey = readFileSync(`${keyPath}.pub`, 'utf8').trim()
            const remoteCommand = `mkdir -p ~/.ssh && chmod 700 ~/.ssh && grep -qxF "${publicKey}" ~/.ssh/authorized_keys 2>/dev/null || printf '%s\\n' "${publicKey}" >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys`
            const steps = `$ ${keygenCommand}\n(clave local generada en "${keyPath}")\n\n$ ${remoteCommand}`

            this.#approvals.attachOutcome(item.id, {
                output: `${steps}\n(ejecutando en ${profile.username}@${profile.host}...)`,
                final: false,
            })

            await this.#runRemote(profile, password, remoteCommand, item.id, task)

            this.#hostCache.updatePrivateKeyPath(profile, keyPath)
            profile.privateKeyPath = keyPath

            this.#approvals.attachOutcome(item.id, {
                output: `${steps}\n(exit 0: clave instalada, la próxima conexión ya no pedirá contraseña)`,
            })
        } catch (err) {
            this.#approvals.attachOutcome(item.id, { error: ErrorMessage.of(err) })
            throw err
        }
    }

    /** Ejecuta el comando en una conexión aparte, cancelable desde el panel. */
    async #runRemote(profile: HostProfile, password: string, command: string, itemId: string, task: RunningTask): Promise<void> {
        const client = await SshClient.open(profile, { password }, this.#verifier)
        let output = ''
        try {
            await new Promise<void>((resolve, reject) => {
                task.start(itemId, (reason) => {
                    client.end()
                    reject(reason)
                })
                client.exec(command, (err, stream) => {
                    if (err) {
                        task.finish()
                        reject(err)
                        return
                    }
                    // Hay que leer también la salida estándar: si nadie la lee, el stream se queda en pausa y
                    // «close» puede no llegar nunca. Se acumula todo para que la persona vea la salida real si falla.
                    stream.on('data', (chunk: Buffer) => {
                        output += chunk.toString('utf8')
                    })
                    stream.stderr.on('data', (chunk: Buffer) => {
                        output += chunk.toString('utf8')
                    })
                    stream.on('close', (code: number | null) => {
                        task.finish()
                        if (code === 0) {
                            resolve()
                            return
                        }
                        const detail = output.trim() ? `: ${output.trim()}` : ''
                        reject(new Error(`la instalación de la clave terminó con código ${code}${detail}`))
                    })
                })
            })
        } finally {
            client.end()
        }
    }

    static #sanitize(text: string): string {
        return text.replace(/[^a-zA-Z0-9._-]/g, '_')
    }
}
