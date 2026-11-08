/**
 * @file Detección de las peticiones de contraseña de `sudo` en la salida de la terminal.
 */

/** Reconoce el prompt de `sudo` para avisar a la persona; la contraseña nunca se intercepta. */
export class SudoPrompt {
    static readonly #PATTERNS = [/\[sudo\] password for .+:/, /^Password:\s*$/m]

    /** Indica si el fragmento de salida contiene una petición de contraseña. */
    static detect(chunk: string): boolean {
        return SudoPrompt.#PATTERNS.some((pattern) => pattern.test(chunk))
    }
}
