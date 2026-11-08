/**
 * @file Conexión SSH de una sesión: autenticación, terminal compartida, comandos y archivos por SFTP.
 */

import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { Client, type ClientChannel, type ConnectConfig, type SFTPWrapper } from 'ssh2'
import type { HostAuth } from '../host-auth.ts'
import { HostCache, type HostProfile } from '../host-cache.ts'
import { ErrorMessage } from '../lib/error-message.ts'
import { RunningTask } from './running-task.ts'
import { ShellCommand, type ExecResult } from './shell-command.ts'
import type { SshKeyInstaller } from './ssh-key-installer.ts'
import { SudoPrompt } from './sudo-prompt.ts'

export type AuthMethod = 'key' | 'password' | null

/** Eventos de la conexión. */
export interface SshClientEvents {
    /** Texto ya decodificado de la terminal, sin caracteres multibyte partidos. */
    data: [string]
    closed: []
    'sudo-prompt': []
}

/**
 * Una sola terminal PTY por conexión, compartida entre la IA (`run_command`) y la persona (terminal
 * en vivo del panel). Lo que el gateway no sabe manejar solo (2FA, preguntas del servidor, sudo)
 * aparece ahí y la persona lo responde escribiendo directamente.
 */
export class SshClient extends EventEmitter<SshClientEvents> {
    static readonly #SUDO_WARNING_COOLDOWN_MS = 5_000

    readonly #sessionId: string
    readonly #profile: HostProfile
    readonly #hostAuth: HostAuth
    readonly #keyInstaller: SshKeyInstaller
    readonly #task = new RunningTask()
    #client: Client | null = null
    #shell: ClientChannel | null = null
    #connectPromise: Promise<void> | null = null
    #queue: Promise<unknown> = Promise.resolve()
    #sudoWarned = false
    #authMethod: AuthMethod = null
    #keyFoundButRejected = false
    #keyJustInstalled = false
    // Los fragmentos del PTY pueden partir un carácter multibyte (ñ, á); el decodificador guarda los bytes sueltos.
    readonly #stdoutDecoder = new StringDecoder('utf8')
    readonly #stderrDecoder = new StringDecoder('utf8')

    constructor(sessionId: string, profile: HostProfile, hostAuth: HostAuth, keyInstaller: SshKeyInstaller) {
        super()
        this.#sessionId = sessionId
        this.#profile = profile
        this.#hostAuth = hostAuth
        this.#keyInstaller = keyInstaller
    }

    /** Abre una conexión SSH con la autenticación indicada. */
    static open(profile: HostProfile, auth: Partial<ConnectConfig>): Promise<Client> {
        return new Promise((resolve, reject) => {
            const client = new Client()
            client
                .on('ready', () => resolve(client))
                .on('error', reject)
                .connect({
                    host: profile.host,
                    port: profile.port,
                    username: profile.username,
                    readyTimeout: 15_000,
                    ...auth,
                })
        })
    }

    get connected(): boolean {
        return this.#shell !== null
    }

    /** Aún conectando (p. ej. esperando la contraseña): no está conectado, pero tampoco hay que sustituirlo. */
    get connecting(): boolean {
        return this.#connectPromise !== null && this.#shell === null
    }

    get hostName(): string {
        return HostCache.label(this.#profile)
    }

    get sessionId(): string {
        return this.#sessionId
    }

    /** Cómo se autenticó de verdad: con la clave guardada o con contraseña. */
    get authMethod(): AuthMethod {
        return this.#authMethod
    }

    /** Había una clave guardada, pero el servidor la rechazó. */
    get keyFoundButRejected(): boolean {
        return this.#keyFoundButRejected
    }

    /** Durante esta conexión se instaló una clave nueva: la próxima vez no hará falta contraseña. */
    get keyJustInstalled(): boolean {
        return this.#keyJustInstalled
    }

    /** Conecta y abre la terminal; varias llamadas a la vez comparten la misma conexión. */
    connect(): Promise<void> {
        if (!this.#connectPromise) {
            this.#connectPromise = this.#establish().catch((err: unknown) => {
                this.#connectPromise = null
                throw err
            })
        }
        return this.#connectPromise
    }

    /** Escribe en la terminal: tanto lo que teclea la persona como los comandos de la IA. */
    write(data: string | Buffer): void {
        this.#shell?.write(data)
    }

    /** Ajusta el PTY al tamaño del xterm del panel; si no, se queda en 80x24 y top, less o nano se ven rotos. */
    resize(cols: number, rows: number): void {
        if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) {
            return
        }
        this.#shell?.setWindow(rows, cols, 0, 0)
    }

    /**
     * Cancela lo que se está ejecutando (un comando o la instalación de una clave). Manda Ctrl+C al
     * servidor y corta la llamada de la IA al momento, sin esperar a que el proceso remoto termine.
     * @param itemId Si se indica, solo cancela si eso es lo que se está ejecutando.
     * @returns `false` si no había nada que cancelar.
     */
    cancelCurrentCommand(itemId?: string): boolean {
        if (!this.#task.isCancellable(itemId)) {
            return false
        }
        this.write('\x03')
        this.#task.abort()
        return true
    }

    /**
     * Ejecuta un comando en la terminal compartida y espera su resultado. Los comandos van en cola:
     * la terminal es una sola.
     * @param itemId Fila del panel del comando, para que cancelar solo corte este.
     */
    async runCommand(command: string, itemId?: string): Promise<ExecResult> {
        await this.connect()
        const run = this.#queue.then(() => this.#runNow(command, itemId))
        this.#queue = run.catch(() => undefined)
        return run
    }

    readFile(remotePath: string): Promise<string> {
        return this.#withSftp((sftp) => new Promise((resolve, reject) => {
            sftp.readFile(remotePath, (err, buffer) => {
                if (err) {
                    reject(err)
                } else {
                    resolve(buffer.toString('utf8'))
                }
            })
        }))
    }

    writeFile(remotePath: string, content: string): Promise<void> {
        return this.#withSftp((sftp) => new Promise((resolve, reject) => {
            sftp.writeFile(remotePath, content, (err) => {
                if (err) {
                    reject(err)
                } else {
                    resolve()
                }
            })
        }))
    }

    /** Cierra la terminal y la conexión. */
    disconnect(): void {
        const hadShell = this.#shell !== null
        this.#shell?.end()
        this.#client?.end()
        this.#reset()
        // Con la terminal abierta, su evento «close» ya avisa (y corta el comando en curso).
        if (!hadShell) {
            this.emit('closed')
        }
    }

    async #establish(): Promise<void> {
        this.#keyFoundButRejected = false
        this.#keyJustInstalled = false
        const keyDetail = await this.#tryStoredKey()

        if (!this.#client) {
            await this.#connectWithPassword(keyDetail)
        }
        await this.#openShell()
    }

    /**
     * Prueba la clave guardada.
     * @returns El detalle real de lo que se probó, que verán la persona y la IA; vacío si funcionó.
     */
    async #tryStoredKey(): Promise<string> {
        const keyPath = this.#profile.privateKeyPath
        if (!keyPath) {
            return 'Todavía no hay ninguna clave guardada en la caché para este servidor.'
        }
        let keyFileExists = false
        try {
            const key = readFileSync(SshClient.#expandHome(keyPath))
            keyFileExists = true
            this.#client = await SshClient.open(this.#profile, { privateKey: key })
            this.#authMethod = 'key'
            return ''
        } catch (err) {
            this.#client = null
            // Distingue «no había clave» de «el servidor la rechazó»: la IA y la persona necesitan saberlo.
            this.#keyFoundButRejected = keyFileExists
            if (keyFileExists) {
                return `Se probó la clave "${keyPath}" y el servidor la rechazó (${ErrorMessage.of(err)}).`
            }
            return `No hay ninguna clave configurada en "${keyPath}" (el archivo no existe o no se pudo leer: ${ErrorMessage.of(err)}).`
        }
    }

    /** Pide la contraseña a la persona, conecta con ella y, si lo pide, instala una clave nueva. */
    async #connectWithPassword(keyDetail: string): Promise<void> {
        const outcome = await this.#hostAuth.requestConnection(this.#sessionId, this.#profile, keyDetail)
        if (outcome === 'denied') {
            throw new Error('El operador humano denegó la conexión SSH a este servidor.')
        }
        if (outcome === 'expired') {
            throw new Error('Nadie respondió a tiempo la solicitud de conexión SSH.')
        }

        this.#client = await SshClient.open(this.#profile, { password: outcome.password })
        this.#authMethod = 'password'
        if (!outcome.saveKey) {
            return
        }

        console.error(`mcp-gateway: generando e instalando una clave nueva en ${this.hostName}...`)
        try {
            await this.#keyInstaller.install(this.#sessionId, this.#profile, outcome.password, this.#task)
            this.#keyJustInstalled = true
            console.error(`mcp-gateway: clave nueva instalada en ${this.hostName}, ya no se pedirá contraseña.`)
        } catch (err) {
            console.error('mcp-gateway: no se pudo generar o instalar la clave nueva (se sigue sin ella):', ErrorMessage.of(err))
        }
    }

    async #openShell(): Promise<void> {
        const client = this.#client
        if (!client) {
            throw new Error('Cliente SSH no conectado.')
        }

        await new Promise<void>((resolve, reject) => {
            client.shell({ term: 'xterm-256color' }, (err, stream) => {
                if (err) {
                    reject(err)
                    return
                }
                this.#shell = stream
                this.#listenToShell(stream, client)
                resolve()
            })
        })
    }

    #listenToShell(stream: ClientChannel, client: Client): void {
        stream.on('data', (chunk: Buffer) => this.#onData(this.#stdoutDecoder.write(chunk)))
        stream.stderr.on('data', (chunk: Buffer) => this.#onData(this.#stderrDecoder.write(chunk)))
        stream.on('close', () => {
            // Un comando en curso termina con un error claro en vez de esperar un marcador que ya no llegará.
            this.#task.abort(new Error('La terminal SSH se cerró antes de que terminara el comando.'))
            // Sin end() la conexión TCP quedaría viva y huérfana aunque la terminal se haya cerrado.
            client.end()
            this.#reset()
            this.emit('closed')
        })
    }

    #onData(text: string): void {
        if (!text) {
            return
        }
        this.emit('data', text)

        // Solo se avisa: la contraseña de sudo nunca se intercepta; la persona la escribe en la terminal.
        if (!this.#sudoWarned && SudoPrompt.detect(text)) {
            this.#sudoWarned = true
            this.emit('sudo-prompt')
            setTimeout(() => {
                this.#sudoWarned = false
            }, SshClient.#SUDO_WARNING_COOLDOWN_MS)
        }
    }

    /**
     * Teclea el comando seguido de un marcador único y espera a que el marcador aparezca en la
     * terminal compartida, sin cerrar la sesión.
     */
    async #runNow(command: string, itemId?: string): Promise<ExecResult> {
        const marker = `__MCP_DONE_${crypto.randomUUID()}__`
        const typed = ShellCommand.needsScript(command) ? await this.#stageScript(command) : command

        return new Promise<ExecResult>((resolve, reject) => {
            let buffer = ''
            const stop = () => {
                this.off('data', onChunk)
                this.#task.finish()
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
            this.on('data', onChunk)
            // Comando y marcador en una sola línea: el PTY solo hace eco de una línea y se sabe descartar.
            this.write(`${typed}; echo "${marker}:$?"\n`)
        })
    }

    /**
     * Sube el comando como script a la carpeta personal del servidor y devuelve la línea que lo
     * ejecuta. Así sudo conserva la terminal para pedir la contraseña.
     */
    async #stageScript(command: string): Promise<string> {
        const scriptPath = await this.#withSftp(async (sftp) => {
            const home = await new Promise<string>((resolve, reject) => {
                sftp.realpath('.', (err, absolute) => {
                    if (err) {
                        reject(err)
                    } else {
                        resolve(absolute)
                    }
                })
            })
            const remotePath = `${home}/.mcp-gateway-cmd-${crypto.randomUUID()}.sh`
            await new Promise<void>((resolve, reject) => {
                sftp.writeFile(remotePath, `${command}\n`, { mode: 0o600 }, (err) => {
                    if (err) {
                        reject(err)
                    } else {
                        resolve()
                    }
                })
            })
            return remotePath
        })
        return ShellCommand.runScriptLine(scriptPath)
    }

    /**
     * Abre un canal SFTP, ejecuta la operación y lo cierra siempre: OpenSSH limita los canales por
     * conexión (MaxSessions) y cada canal sin cerrar acaba en «Channel open failure».
     */
    async #withSftp<T>(operation: (sftp: SFTPWrapper) => Promise<T>): Promise<T> {
        await this.connect()
        const client = this.#client
        if (!client) {
            throw new Error('Cliente SSH no conectado todavía.')
        }
        const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
            client.sftp((err, channel) => {
                if (err) {
                    reject(err)
                } else {
                    resolve(channel)
                }
            })
        })
        // Un «error» sin escuchador tumbaría el proceso entero.
        sftp.on('error', () => undefined)
        try {
            return await operation(sftp)
        } finally {
            sftp.end()
        }
    }

    #reset(): void {
        this.#shell = null
        this.#client = null
        this.#connectPromise = null
        this.#authMethod = null
    }

    static #expandHome(filePath: string): string {
        return filePath.startsWith('~') ? path.join(os.homedir(), filePath.slice(1)) : filePath
    }
}
