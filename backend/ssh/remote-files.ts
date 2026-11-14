/**
 * @file Archivos del servidor remoto por SFTP: leer texto, escribirlo y subir los scripts de los comandos largos.
 */

import crypto from 'node:crypto'
import type { SFTPWrapper } from 'ssh2'
import type { SshLink } from './ssh-link.ts'

/** Operaciones de archivos sobre un enlace SSH abierto. */
export class RemoteFiles {
    readonly #link: SshLink

    constructor(link: SshLink) {
        this.#link = link
    }

    /** Lee un archivo de texto; rechaza los que no son UTF-8 para no estropearlos al editarlos. */
    read(remotePath: string): Promise<string> {
        return this.#link.withSftp((sftp) => new Promise((resolve, reject) => {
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

    write(remotePath: string, content: string): Promise<void> {
        return this.#link.withSftp((sftp) => RemoteFiles.#writeFile(sftp, remotePath, content))
    }

    /**
     * Sube un script a la carpeta personal del servidor, legible solo por su dueño.
     * @returns Ruta absoluta del script.
     */
    stageScript(content: string): Promise<string> {
        return this.#link.withSftp(async (sftp) => {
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
            await RemoteFiles.#writeFile(sftp, remotePath, content, 0o600)
            return remotePath
        })
    }

    static #writeFile(sftp: SFTPWrapper, remotePath: string, content: string, mode?: number): Promise<void> {
        return new Promise((resolve, reject) => {
            sftp.writeFile(remotePath, content, mode === undefined ? {} : { mode }, (err) => {
                if (err) {
                    reject(err)
                } else {
                    resolve()
                }
            })
        })
    }
}
