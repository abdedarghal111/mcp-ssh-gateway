/**
 * @file Servidor SSH de pruebas en Docker (`test-server/Dockerfile`) para los tests de integración.
 */

import { execFileSync } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

/** Arranca y para el contenedor con sshd, sudo y el usuario de pruebas. */
export class TestSshServer {
    static readonly USERNAME = 'tester'
    static readonly PASSWORD = 'tester-pass'
    static readonly #IMAGE = 'mcp-gateway-test-ssh'
    static readonly #DOCKERFILE_DIR = path.resolve(import.meta.dirname, '..', '..', '..', 'test-server')

    #containerId = ''
    #port = 0

    /** Indica si Docker está disponible; sin él, los tests de integración se saltan. */
    static available(): boolean {
        try {
            execFileSync('docker', ['info'], { stdio: 'ignore' })
            return true
        } catch {
            return false
        }
    }

    get host(): string {
        return '127.0.0.1'
    }

    get port(): number {
        return this.#port
    }

    /** Construye la imagen (la primera vez tarda; luego sale de la caché) y arranca un contenedor nuevo. */
    async start(): Promise<void> {
        execFileSync('docker', ['build', '-q', '-t', TestSshServer.#IMAGE, TestSshServer.#DOCKERFILE_DIR], { stdio: 'ignore' })
        this.#containerId = execFileSync('docker', ['run', '-d', '--rm', '-p', '127.0.0.1::22', TestSshServer.#IMAGE], { encoding: 'utf8' }).trim()
        const mapping = execFileSync('docker', ['port', this.#containerId, '22/tcp'], { encoding: 'utf8' }).trim().split('\n')[0]
        this.#port = Number(mapping.split(':').pop())
        await this.#waitForBanner()
    }

    /** Para y borra el contenedor. */
    stop(): void {
        if (this.#containerId) {
            execFileSync('docker', ['rm', '-f', this.#containerId], { stdio: 'ignore' })
            this.#containerId = ''
        }
    }

    /** Espera a que sshd salude con su versión, señal de que ya acepta conexiones. */
    async #waitForBanner(): Promise<void> {
        for (let attempt = 0; attempt < 60; attempt++) {
            if (await this.#readsBanner()) {
                return
            }
            await sleep(500)
        }
        throw new Error('El servidor SSH de pruebas no arrancó a tiempo.')
    }

    #readsBanner(): Promise<boolean> {
        return new Promise((resolve) => {
            const socket = net.connect(this.#port, this.host)
            socket.setTimeout(1000)
            socket.once('data', (chunk) => {
                socket.destroy()
                resolve(chunk.toString().startsWith('SSH-'))
            })
            socket.once('error', () => resolve(false))
            socket.once('timeout', () => {
                socket.destroy()
                resolve(false)
            })
        })
    }
}
