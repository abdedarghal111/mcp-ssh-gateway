/**
 * @file Llamadas REST del panel al backend.
 */

import type { Decision } from './types.ts'

/**
 * Acciones del operador que van por REST. Ninguna devuelve estado: el panel se actualiza con los eventos del
 * WebSocket. Si una llamada falla, lanza un `Error` con el mensaje del backend o uno genérico.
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

    /** Cierra una sesión desde el panel. */
    static closeSession(sessionId: string): Promise<void> {
        return GatewayApi.#post(`/api/sessions/${sessionId}/close`, 'No se pudo cerrar la sesión')
    }

    /** Hace un POST y lanza un error si la respuesta no es correcta. */
    static async #post(url: string, fallback: string, body?: object): Promise<void> {
        const init: RequestInit = { method: 'POST' }
        if (body) {
            init.headers = { 'Content-Type': 'application/json' }
            init.body = JSON.stringify(body)
        }
        const response = await fetch(url, init)
        if (!response.ok) {
            throw new Error(await GatewayApi.#errorMessage(response, fallback))
        }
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
