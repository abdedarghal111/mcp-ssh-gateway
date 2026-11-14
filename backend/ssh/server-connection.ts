/**
 * @file Conexión de una sesión con su servidor: autenticación, terminal compartida, comandos y archivos.
 */

import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { HostAuth } from '../host-auth.ts'
import { ErrorMessage } from '../lib/error-message.ts'
import { CommandRunner } from './command-runner.ts'
import { HostKeyMismatchError, type KnownHost } from './known-host.ts'
import { RemoteFiles } from './remote-files.ts'
import { RunningTask } from './running-task.ts'
import type { ExecResult } from './shell-command.ts'
import { SshLink } from './ssh-link.ts'
import type { SshKeyInstaller } from './ssh-key-installer.ts'
import { Terminal } from './terminal.ts'

export type AuthMethod = 'key' | 'password' | null

/** Eventos de la conexión. */
export interface ServerConnectionEvents {
    /** Texto ya decodificado de la terminal. */
    data: [string]
    /** La terminal ya está abierta y lista. */
    opened: []
    closed: []
    'sudo-prompt': []
    'sudo-answered': []
}

/** Lo que tiene abierto una conexión establecida. */
interface OpenParts {
    link: SshLink
    terminal: Terminal
    files: RemoteFiles
    runner: CommandRunner
}

/**
 * Fachada que reúne las piezas de una conexión: el enlace SSH, la terminal, la cola de comandos y
 * los archivos. Cada instancia conecta una sola vez: cerrada (por la persona, la IA o el servidor)
 * ya no se reabre, y para volver hay que pasar otra vez por `connect_server`.
 */
export class ServerConnection extends EventEmitter<ServerConnectionEvents> {
    readonly sessionId: string
    readonly host: KnownHost
    readonly #hostAuth: HostAuth
    readonly #keyInstaller: SshKeyInstaller
    /** Lo que se ejecuta ahora (un comando o la instalación de una clave), para poder cancelarlo. */
    readonly #task = new RunningTask()
    #pendingLink: SshLink | null = null
    #parts: OpenParts | null = null
    #connectPromise: Promise<void> | null = null
    #ended = false
    #authMethod: AuthMethod = null
    #keyFoundButRejected = false
    #keyJustInstalled = false

    constructor(sessionId: string, host: KnownHost, hostAuth: HostAuth, keyInstaller: SshKeyInstaller) {
        super()
        this.sessionId = sessionId
        this.host = host
        this.#hostAuth = hostAuth
        this.#keyInstaller = keyInstaller
    }

    get connected(): boolean {
        return this.#parts !== null
    }

    /** Aún conectando (p. ej. esperando la contraseña): no está conectada, pero tampoco hay que sustituirla. */
    get connecting(): boolean {
        return this.#connectPromise !== null && this.#parts === null
    }

    get hostName(): string {
        return this.host.label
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
        return this.#parts?.terminal.history ?? ''
    }

    /** Sudo está esperando la contraseña en la terminal. */
    get waitingForSudo(): boolean {
        return this.#parts?.terminal.waitingForSudo ?? false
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

    /** Escribe en la terminal lo que teclea la persona. */
    write(data: string): void {
        this.#parts?.terminal.write(data)
    }

    resize(cols: number, rows: number): void {
        this.#parts?.terminal.resize(cols, rows)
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
     * Ejecuta un comando en la terminal compartida y espera su resultado.
     * @param itemId Acción del panel del comando, para que cancelar solo corte este.
     */
    async runCommand(command: string, itemId?: string): Promise<ExecResult> {
        return (await this.#open()).runner.run(command, itemId)
    }

    async readFile(remotePath: string): Promise<string> {
        return (await this.#open()).files.read(remotePath)
    }

    async writeFile(remotePath: string, content: string): Promise<void> {
        return (await this.#open()).files.write(remotePath, content)
    }

    /** Cierra la terminal y la conexión para siempre, también si aún se estaba estableciendo. */
    disconnect(): void {
        this.#ended = true
        const parts = this.#parts
        this.#pendingLink?.close()
        this.#pendingLink = null
        if (parts) {
            // Su evento «closed» cierra el enlace y avisa (y corta el comando en curso).
            parts.terminal.close()
            this.#onTerminalClosed(parts.link)
        } else {
            this.#connectPromise = null
            this.emit('closed')
        }
    }

    async #open(): Promise<OpenParts> {
        await this.connect()
        if (!this.#parts) {
            throw new Error('La terminal SSH ya no está abierta. Llama a connect_server de nuevo.')
        }
        return this.#parts
    }

    async #establish(): Promise<void> {
        this.#keyFoundButRejected = false
        this.#keyJustInstalled = false
        const keyDetail = await this.#tryStoredKey()
        this.#throwIfEnded()
        if (!this.#pendingLink) {
            await this.#connectWithPassword(keyDetail)
            this.#throwIfEnded()
        }
        await this.#openTerminal()
    }

    /** Si se desconectó mientras se establecía, cierra lo que se haya abierto entretanto. */
    #throwIfEnded(): void {
        if (!this.#ended) {
            return
        }
        this.#pendingLink?.close()
        this.#pendingLink = null
        throw new Error('La conexión SSH se cerró mientras se establecía.')
    }

    /**
     * Prueba la clave guardada.
     * @returns El detalle real de lo que se probó, que verán la persona y la IA; vacío si funcionó.
     */
    async #tryStoredKey(): Promise<string> {
        const keyPath = this.host.privateKeyPath
        if (!keyPath) {
            return 'Todavía no hay ninguna clave guardada en la caché para este servidor.'
        }
        let keyFileExists = false
        try {
            const privateKey = readFileSync(ServerConnection.#expandHome(keyPath))
            keyFileExists = true
            this.#pendingLink = await SshLink.open(this.host, { privateKey })
            this.#authMethod = 'key'
            return ''
        } catch (err) {
            // Un servidor que no es el esperado no merece que se le pida la contraseña.
            if (err instanceof HostKeyMismatchError) {
                throw err
            }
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
        const outcome = await this.#hostAuth.requestConnection(this.sessionId, this.host, keyDetail)
        if (outcome === 'denied') {
            throw new Error('El operador humano denegó la conexión SSH a este servidor.')
        }
        if (outcome === 'expired') {
            throw new Error('Nadie respondió a tiempo la solicitud de conexión SSH.')
        }
        this.#throwIfEnded()

        this.#pendingLink = await SshLink.open(this.host, { password: outcome.password })
        this.#authMethod = 'password'
        if (!outcome.saveKey) {
            return
        }

        console.error(`mcp-gateway: generando e instalando una clave nueva en ${this.hostName}...`)
        try {
            await this.#keyInstaller.install(this.sessionId, this.host, outcome.password, this.#task)
            this.#keyJustInstalled = true
            console.error(`mcp-gateway: clave nueva instalada en ${this.hostName}, ya no se pedirá contraseña.`)
        } catch (err) {
            console.error('mcp-gateway: no se pudo generar o instalar la clave nueva (se sigue sin ella):', ErrorMessage.of(err))
        }
    }

    async #openTerminal(): Promise<void> {
        const link = this.#pendingLink
        if (!link) {
            throw new Error('Cliente SSH no conectado.')
        }
        const channel = await link.openShell()
        if (this.#ended) {
            channel.end()
            link.close()
            throw new Error('La conexión SSH se cerró mientras se establecía.')
        }
        this.#pendingLink = null

        const terminal = new Terminal(channel)
        terminal.on('data', (text) => this.emit('data', text))
        terminal.on('sudo-prompt', () => this.emit('sudo-prompt'))
        terminal.on('sudo-answered', () => this.emit('sudo-answered'))
        terminal.on('closed', () => this.#onTerminalClosed(link))
        const files = new RemoteFiles(link)
        this.#parts = { link, terminal, files, runner: new CommandRunner(terminal, files, this.#task) }
        this.emit('opened')
    }

    /** La terminal se ha cerrado (o se va a cerrar): la conexión termina con ella. */
    #onTerminalClosed(link: SshLink): void {
        if (!this.#parts) {
            return
        }
        this.#ended = true
        // Un comando en curso termina con un error claro en vez de esperar un marcador que ya no llegará.
        this.#task.abort(new Error('La terminal SSH se cerró antes de que terminara el comando.'))
        this.#parts.terminal.endSudoWait()
        this.#parts = null
        this.#connectPromise = null
        this.#authMethod = null
        // Sin cerrar el enlace, la conexión TCP quedaría viva y huérfana aunque la terminal se haya cerrado.
        link.close()
        this.emit('closed')
    }

    static #expandHome(filePath: string): string {
        return filePath.startsWith('~') ? path.join(os.homedir(), filePath.slice(1)) : filePath
    }
}
