/**
 * @file Notificaciones de escritorio para lo que llega mientras no se mira el panel.
 */

/**
 * Avisa con una notificación del sistema solo cuando la pestaña no está a la vista: si el operador está mirando
 * el panel, ya lo ve aparecer y no hace falta molestarle.
 */
export class Notifier {
    static readonly #TAG = 'mcp-gateway-pending'

    /** Pide permiso para notificar, si aún no se ha concedido ni denegado. */
    static async requestPermission(): Promise<void> {
        if (!('Notification' in window)) {
            return
        }
        if (Notification.permission === 'default') {
            await Notification.requestPermission()
        }
    }

    /** Muestra una notificación si hay permiso y la pestaña no tiene el foco. */
    static notifyIfAway(title: string, body: string): void {
        if (!('Notification' in window) || Notification.permission !== 'granted') {
            return
        }
        if (document.hasFocus() && !document.hidden) {
            return
        }
        const notification = new Notification(title, { body, tag: Notifier.#TAG })
        notification.onclick = () => {
            window.focus()
            notification.close()
        }
    }
}
