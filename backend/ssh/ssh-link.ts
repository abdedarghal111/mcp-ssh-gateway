/**
 * @file Enlace SSH autenticado con un servidor: abre la terminal, ejecuta comandos sueltos y abre canales SFTP.
 */

import { Client, type ClientChannel, type ConnectConfig, type SFTPWrapper } from 'ssh2'
import type { HostKeyMismatchError, KnownHost } from './known-host.ts'

/** Credencial con la que se abre el enlace: la clave guardada o la contraseña escrita en el panel. */
export type SshAuth = { privateKey: Buffer } | { password: string }

/** Salida completa de un comando ejecutado aparte, fuera de la terminal compartida. */
export interface ExecOutput {
    output: string
    exitCode: number | null
}

/** Envoltorio de una conexión `ssh2` ya autenticada, con sus operaciones en forma de promesa. */
export class SshLink {
    static readonly #READY_TIMEOUT_MS = 15_000

    readonly #client: Client

    private constructor(client: Client) {
        this.#client = client
    }

    /**
     * Abre un enlace con el servidor. Su clave se comprueba antes de autenticarse, así que ninguna
     * credencial llega a un servidor que no sea el esperado.
     */
    static open(host: KnownHost, auth: SshAuth): Promise<SshLink> {
        return new Promise((resolve, reject) => {
            let mismatch: HostKeyMismatchError | null = null
            const client = new Client()
            client
                .on('ready', () => resolve(new SshLink(client)))
                .on('error', (err) => reject(mismatch ?? err))
                .connect({
                    host: host.host,
                    port: host.port,
                    username: host.username,
                    readyTimeout: SshLink.#READY_TIMEOUT_MS,
                    hostVerifier: (key: Buffer) => {
                        mismatch = host.verifyHostKey(key)
                        return mismatch === null
                    },
                    ...(auth as Partial<ConnectConfig>),
                })
        })
    }

    /** Abre la terminal PTY interactiva. */
    openShell(): Promise<ClientChannel> {
        return new Promise((resolve, reject) => {
            this.#client.shell({ term: 'xterm-256color' }, (err, stream) => {
                if (err) {
                    reject(err)
                } else {
                    resolve(stream)
                }
            })
        })
    }

    /** Ejecuta un comando en un canal propio y devuelve toda su salida al terminar. */
    exec(command: string): Promise<ExecOutput> {
        return new Promise((resolve, reject) => {
            this.#client.exec(command, (err, stream) => {
                if (err) {
                    reject(err)
                    return
                }
                // Hay que leer también la salida estándar: si nadie la lee, el stream se queda en pausa
                // y «close» puede no llegar nunca.
                let output = ''
                stream.on('data', (chunk: Buffer) => {
                    output += chunk.toString('utf8')
                })
                stream.stderr.on('data', (chunk: Buffer) => {
                    output += chunk.toString('utf8')
                })
                stream.on('close', (code: number | null) => resolve({ output, exitCode: code }))
            })
        })
    }

    /**
     * Abre un canal SFTP, ejecuta la operación y lo cierra siempre: OpenSSH limita los canales por
     * conexión (MaxSessions) y cada canal sin cerrar acaba en «Channel open failure».
     */
    async withSftp<T>(operation: (sftp: SFTPWrapper) => Promise<T>): Promise<T> {
        const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
            this.#client.sftp((err, channel) => {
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

    /** Cierra la conexión TCP. */
    close(): void {
        this.#client.end()
    }
}
