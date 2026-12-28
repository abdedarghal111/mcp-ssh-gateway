/**
 * @file Llamadas REST del panel al backend.
 */

import type { Decision, SavedData, Session } from './types.ts'

/**
 * Acciones del operador que van por REST. El panel se actualiza con los eventos del WebSocket, así que no
 * devuelven estado, salvo las de servidores y claves guardados: solo las cambia el panel y no tienen evento.
 * Si una llamada falla, lanza un `Error` con el mensaje del backend o uno genérico.
 */
export class GatewayApi {
    /** Resuelve un pendiente con la decisión del operador. */
    static resolvePending(id: string, decision: Decision): Promise<void> {
        return GatewayApi.#post(`/api/pending/${id}/${decision}`, 'No se pudo resolver el pendiente')
    }

    /** Deniega un pendiente con un motivo opcional, que el backend hace llegar a la IA. */
    static denyPending(id: string, reason: string): Promise<void> {
        return GatewayApi.#post(`/api/pending/${id}/deny`, 'No se pudo denegar el pendiente', { reason })
    }

    /** Corta una ejecución en curso (envía Ctrl+C al servidor). */
    static cancelPending(id: string): Promise<void> {
        return GatewayApi.#post(`/api/pending/${id}/cancel`, 'No se pudo cancelar')
    }

    /** Envía la contraseña SSH directamente al backend; nunca pasa por la IA. */
    static sendSshPassword(id: string, password: string, saveKey: boolean): Promise<void> {
        return GatewayApi.#post(`/api/pending/${id}/ssh-password`, 'No se pudo enviar la contraseña', { password, saveKey })
    }

    /**
     * Abre una sesión y empieza a conectarla con un servidor.
     * @param address Con la forma `usuario@host:puerto`.
     * @returns El id de la sesión nueva.
     */
    static async openSession(address: string): Promise<string> {
        const response = await GatewayApi.#send('/api/sessions', 'No se pudo abrir la sesión', { address })
        const { session } = (await response.json()) as { session: Session }
        return session.id
    }

    /** Empieza a conectar una sesión que ya existe con un servidor. */
    static connectSession(sessionId: string, address: string): Promise<void> {
        return GatewayApi.#post(`/api/sessions/${sessionId}/connect`, 'No se pudo conectar', { address })
    }

    /** Cierra una sesión desde el panel. */
    static closeSession(sessionId: string): Promise<void> {
        return GatewayApi.#post(`/api/sessions/${sessionId}/close`, 'No se pudo cerrar la sesión')
    }

    /** Servidores y claves guardados. */
    static async savedData(): Promise<SavedData> {
        const response = await fetch('/api/servers')
        if (!response.ok) {
            throw new Error(await GatewayApi.#errorMessage(response, 'No se pudieron leer los servidores guardados'))
        }
        return (await response.json()) as SavedData
    }

    /** Guarda una dirección `usuario@host:puerto`. */
    static async saveServer(address: string): Promise<SavedData> {
        const response = await GatewayApi.#send('/api/servers', 'No se pudo guardar el servidor', { address })
        return (await response.json()) as SavedData
    }

    /** Quita una dirección guardada. */
    static async removeServer(address: string): Promise<SavedData> {
        const response = await GatewayApi.#send('/api/servers/remove', 'No se pudo quitar el servidor', { address })
        return (await response.json()) as SavedData
    }

    /** Borra una clave SSH de este equipo. */
    static async removeKey(file: string): Promise<SavedData> {
        const response = await GatewayApi.#send('/api/keys/remove', 'No se pudo borrar la clave', { file })
        return (await response.json()) as SavedData
    }

    /** Hace un POST del que no interesa la respuesta. */
    static async #post(url: string, fallback: string, body?: object): Promise<void> {
        await GatewayApi.#send(url, fallback, body)
    }

    /** Hace un POST y lanza un error si la respuesta no es correcta. */
    static async #send(url: string, fallback: string, body?: object): Promise<Response> {
        const init: RequestInit = { method: 'POST' }
        if (body) {
            init.headers = { 'Content-Type': 'application/json' }
            init.body = JSON.stringify(body)
        }
        const response = await fetch(url, init)
        if (!response.ok) {
            throw new Error(await GatewayApi.#errorMessage(response, fallback))
        }
        return response
    }

    /** Mensaje de error del backend, o el genérico si no lo trae. */
    static async #errorMessage(response: Response, fallback: string): Promise<string> {
        try {
            const data = await response.json()
            return typeof data?.error === 'string' ? data.error : fallback
        } catch {
            return fallback
        }
    }
}
