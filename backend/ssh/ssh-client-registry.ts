/**
 * @file Registro de las conexiones SSH activas, una por sesión.
 */

import { EventEmitter } from 'node:events'
import type { HostAuth } from '../host-auth.ts'
import type { HostProfile } from '../host-cache.ts'
import type { SessionManager } from '../session-manager.ts'
import type { HostKeyVerifier } from './host-key-verifier.ts'
import { SshClient } from './ssh-client.ts'
import type { SshKeyInstaller } from './ssh-key-installer.ts'

/** Eventos del registro. */
export interface SshClientRegistryEvents {
    /** Conexión nueva, para que el WebSocket se suscriba a ella en cuanto existe. */
    created: [SshClient]
}

/**
 * Cada sesión tiene su propia conexión, aunque dos sesiones apunten al mismo servidor: no comparten
 * terminal ni historial. Así «abrir sesión, conectar, ejecutar, desconectar, cerrar» encaja uno a uno.
 */
export class SshClientRegistry extends EventEmitter<SshClientRegistryEvents> {
    readonly #sessions: SessionManager
    readonly #hostAuth: HostAuth
    readonly #keyInstaller: SshKeyInstaller
    readonly #verifier: HostKeyVerifier
    readonly #bySession = new Map<string, SshClient>()

    constructor(sessions: SessionManager, hostAuth: HostAuth, keyInstaller: SshKeyInstaller, verifier: HostKeyVerifier) {
        super()
        this.#sessions = sessions
        this.#hostAuth = hostAuth
        this.#keyInstaller = keyInstaller
        this.#verifier = verifier
        // Una sesión cerrada (por la IA, la persona o la caducidad) no deja su conexión viva.
        sessions.on('session:closed', (session) => this.#remove(session.id))
    }

    /**
     * Devuelve la conexión de la sesión o crea una nueva con el servidor indicado. Una conexión
     * desconectada se sustituye, porque reutilizarla volvería al servidor anterior en lugar del
     * que acaba de elegir la IA. Una que aún está conectando no se sustituye: quedaría huérfana.
     * @throws Error si la sesión ya está cerrada: nadie quitaría después esa conexión.
     */
    getOrCreate(sessionId: string, profile: HostProfile): SshClient {
        if (this.#sessions.get(sessionId)?.status !== 'active') {
            throw new Error('La sesión ya está cerrada: no se abre ninguna conexión nueva.')
        }
        const existing = this.#bySession.get(sessionId)
        if (existing && (existing.connected || existing.connecting)) {
            return existing
        }
        if (existing) {
            existing.disconnect()
            // El WebSocket se suscribió al crearla; ya no emitirá nada útil.
            existing.removeAllListeners()
        }
        const client = new SshClient(sessionId, profile, this.#hostAuth, this.#keyInstaller, this.#verifier)
        this.#bySession.set(sessionId, client)
        this.emit('created', client)
        return client
    }

    get(sessionId: string): SshClient | undefined {
        return this.#bySession.get(sessionId)
    }

    /** Conexiones con la terminal abierta. */
    listConnected(): SshClient[] {
        return Array.from(this.#bySession.values()).filter((client) => client.connected)
    }

    #remove(sessionId: string): void {
        const client = this.#bySession.get(sessionId)
        if (!client) {
            return
        }
        client.disconnect()
        this.#bySession.delete(sessionId)
    }
}
