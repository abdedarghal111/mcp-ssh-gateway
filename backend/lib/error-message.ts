/**
 * @file Texto legible de cualquier error capturado.
 */

/** Convierte lo que llega a un `catch` en un mensaje para la IA o el panel. */
export class ErrorMessage {
    static of(err: unknown): string {
        return err instanceof Error ? err.message : String(err)
    }
}
