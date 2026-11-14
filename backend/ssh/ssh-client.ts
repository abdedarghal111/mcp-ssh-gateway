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
import { HostKeyMismatchError, type HostKeyVerifier } from './host-key-verifier.ts'
import { RunningTask } from './running-task.ts'
import { ShellCommand, type ExecResult } from './shell-command.ts'
import type { SshKeyInstaller } from './ssh-key-installer.ts'
import { SudoPrompt } from './sudo-prompt.ts'

export type AuthMethod = 'key' | 'password' | null

/** Eventos de la conexión. */
export interface SshClientEvents {
    /** Texto ya decodificado de la terminal, sin caracteres multibyte partidos. */
    data: [string]
    /** La terminal ya está abierta y lista. */
    opened: []
    closed: []
    /** Sudo pide la contraseña y espera a que la persona la escriba. */
    'sudo-prompt': []
    /** Ya no hay ninguna contraseña de sudo esperando. */
    'sudo-answered': []
}

/**
 * Una sola terminal PTY por conexión, compartida entre la IA (`run_command`) y la persona (terminal
 * en vivo del panel). Lo que el gateway no sabe manejar solo (2FA, preguntas del servidor, sudo)
 * aparece ahí y la persona lo responde escribiendo directamente.
 *
 * Cada instancia conecta una sola vez: cerrada (por la persona, la IA o el servidor) ya no se
 * reabre, y para volver hay que pasar otra vez por `connect_server`.
 */
export class SshClient extends EventEmitter<SshClientEvents> {
    static readonly #SUDO_WARNING_COOLDOWN_MS = 5_000
    /** Salida reciente que se guarda para enseñarla al reabrir el panel. */
    static readonly #HISTORY_LIMIT = 100_000
    /** Sin paginador: `less` dejaría la terminal esperando teclas y el comando no terminaría nunca. */
    static readonly #SHELL_SETUP = 'export PAGER=cat GIT_PAGER=cat SYSTEMD_PAGER=cat MANPAGER=cat'

    readonly #sessionId: string
    readonly #profile: HostProfile
    readonly #hostAuth: HostAuth
    readonly #keyInstaller: SshKeyInstaller
    readonly #verifier: HostKeyVerifier
    readonly #task = new RunningTask()
    #client: Client | null = null
    #shell: ClientChannel | null = null
    #connectPromise: Promise<void> | null = null
    #queue: Promise<unknown> = Promise.resolve()
    #ended = false
    #history = ''
    #waitingForSudo = false
    #sudoWarned = false
    #authMethod: AuthMethod = null
    #keyFoundButRejected = false
    #keyJustInstalled = false
    // Los fragmentos del PTY pueden partir un carácter multibyte (ñ, á); el decodificador guarda los bytes sueltos.
    readonly #stdoutDecoder = new StringDecoder('utf8')
    readonly #stderrDecoder = new StringDecoder('utf8')

    constructor(sessionId: string, profile: HostProfile, hostAuth: HostAuth, keyInstaller: SshKeyInstaller, verifier: HostKeyVerifier) {
        super()
        this.#sessionId = sessionId
        this.#profile = profile
        this.#hostAuth = hostAuth
        this.#keyInstaller = keyInstaller
        this.#verifier = verifier
    }

    /**
     * Abre una conexión SSH con la autenticación indicada. La clave del servidor se comprueba antes
     * de autenticarse, así que ninguna credencial llega a un servidor que no sea el esperado.
     */
    static open(profile: HostProfile, auth: Partial<ConnectConfig>, verifier: HostKeyVerifier): Promise<Client> {
        return new Promise((resolve, reject) => {
            let mismatch: HostKeyMismatchError | null = null
            const client = new Client()
            client
                .on('ready', () => resolve(client))
                .on('error', (err) => reject(mismatch ?? err))
                .connect({
                    host: profile.host,
                    port: profile.port,
                    username: profile.username,
                    readyTimeout: 15_000,
                    hostVerifier: (key: Buffer) => {
                        mismatch = verifier.check(profile, key)
                        return mismatch === null
                    },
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

    /** Salida reciente de la terminal, para quien abre el panel cuando ya estaba en marcha. */
    get history(): string {
        return this.#history
    }

    /** Sudo está esperando la contraseña en la terminal. */
    get waitingForSudo(): boolean {
        return this.#waitingForSudo
    }

    /** Conecta y abre la terminal; varias llamadas a la vez comparten la misma conexión. */
    connect(): Promise<void> {
        if (this.#ended) {
            return Promise.reject(new Error('Esta conexión SSH ya se cerró. Llama a connect_server de nuevo.'))
        }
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
        // Con Intro (o Ctrl+C) la contraseña de sudo ya está respondida, bien o mal.
        if (/[\r\n\x03]/.test(data.toString())) {
            this.#setWaitingForSudo(false)
        }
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

    /** Lee un archivo de texto; rechaza los que no son UTF-8 para no estropearlos al editarlos. */
    readFile(remotePath: string): Promise<string> {
        return this.#withSftp((sftp) => new Promise((resolve, reject) => {
            sftp.readFile(remotePath, (err, buffer) => {
                if (err) {
                    reject(err)
                    return
                }
                try {
                    resolve(new TextDecoder('utf-8', { fatal: true }).decode(buffer))
                } catch {
                    reject(new Error(`${remotePath} no es un archivo de texto UTF-8: no se puede leer ni editar con estos tools.`))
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

    /** Cierra la terminal y la conexión para siempre, también si aún se estaba estableciendo. */
    disconnect(): void {
        this.#ended = true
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
        this.#throwIfEnded()

        if (!this.#client) {
            await this.#connectWithPassword(keyDetail)
            this.#throwIfEnded()
        }
        await this.#openShell()
    }

    /** Si se desconectó mientras se establecía, cierra lo que se haya abierto entretanto. */
    #throwIfEnded(): void {
        if (!this.#ended) {
            return
        }
        this.#client?.end()
        this.#client = null
        throw new Error('La conexión SSH se cerró mientras se establecía.')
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
            this.#client = await SshClient.open(this.#profile, { privateKey: key }, this.#verifier)
            this.#authMethod = 'key'
            return ''
        } catch (err) {
            // Un servidor que no es el esperado no merece que se le pida la contraseña.
            if (err instanceof HostKeyMismatchError) {
                throw err
            }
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
        this.#throwIfEnded()

        this.#client = await SshClient.open(this.#profile, { password: outcome.password }, this.#verifier)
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
                if (this.#ended) {
                    stream.end()
                    client.end()
                    reject(new Error('La conexión SSH se cerró mientras se establecía.'))
                    return
                }
                this.#shell = stream
                this.#history = ''
                this.#listenToShell(stream, client)
                resolve()
            })
        })
        this.#queue = this.#runNow(SshClient.#SHELL_SETUP).catch(() => undefined)
        this.emit('opened')
    }

    #listenToShell(stream: ClientChannel, client: Client): void {
        stream.on('data', (chunk: Buffer) => this.#onData(this.#stdoutDecoder.write(chunk)))
        stream.stderr.on('data', (chunk: Buffer) => this.#onData(this.#stderrDecoder.write(chunk)))
        stream.on('close', () => {
            this.#ended = true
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
        this.#history = SshClient.#trimHistory(this.#history + text)
        this.emit('data', text)

        // Solo se avisa: la contraseña de sudo nunca se intercepta; la persona la escribe en la terminal.
        if (SudoPrompt.detect(text)) {
            this.#setWaitingForSudo(true)
        }
    }

    #setWaitingForSudo(waiting: boolean): void {
        if (waiting === this.#waitingForSudo) {
            // Un prompt repetido (contraseña errónea) vuelve a avisar, pero no más de una vez cada pocos segundos.
            if (waiting && !this.#sudoWarned) {
                this.#warnSudo()
            }
            return
        }
        this.#waitingForSudo = waiting
        if (waiting) {
            this.#warnSudo()
        } else {
            this.emit('sudo-answered')
        }
    }

    #warnSudo(): void {
        this.#sudoWarned = true
        this.emit('sudo-prompt')
        setTimeout(() => {
            this.#sudoWarned = false
        }, SshClient.#SUDO_WARNING_COOLDOWN_MS)
    }

    /**
     * Teclea el comando seguido de un marcador único y espera a que el marcador aparezca en la
     * terminal compartida, sin cerrar la sesión.
     */
    async #runNow(command: string, itemId?: string): Promise<ExecResult> {
        if (!this.#shell) {
            throw new Error('La terminal SSH ya no está abierta. Llama a connect_server de nuevo.')
        }
        const marker = `__MCP_DONE_${crypto.randomUUID()}__`
        const typed = ShellCommand.needsScript(command) ? await this.#stageScript(command) : command

        return new Promise<ExecResult>((resolve, reject) => {
            let buffer = ''
            const stop = () => {
                this.off('data', onChunk)
                this.#task.finish()
                this.#setWaitingForSudo(false)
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
            // Todo en una sola línea: bash la lee entera antes de ejecutar nada, también con sudo.
            this.write(`${ShellCommand.typedLine(typed, marker)}\n`)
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
                sftp.writeFile(remotePath, ShellCommand.scriptContent(command), { mode: 0o600 }, (err) => {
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
        this.#setWaitingForSudo(false)
    }

    /** Recorta el historial por el principio, empezando en una línea entera. */
    static #trimHistory(history: string): string {
        if (history.length <= SshClient.#HISTORY_LIMIT) {
            return history
        }
        const cut = history.slice(-SshClient.#HISTORY_LIMIT)
        const firstNewline = cut.indexOf('\n')
        return firstNewline === -1 ? cut : cut.slice(firstNewline + 1)
    }

    static #expandHome(filePath: string): string {
        return filePath.startsWith('~') ? path.join(os.homedir(), filePath.slice(1)) : filePath
    }
}
