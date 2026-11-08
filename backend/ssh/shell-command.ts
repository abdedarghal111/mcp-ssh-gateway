/**
 * @file Cómo se teclea un comando en la terminal compartida y cómo se reconoce cuándo ha terminado.
 */

import stripAnsi from 'strip-ansi'

/** Salida real de un comando y su código de salida. */
export interface ExecResult {
    output: string
    exitCode: number | null
}

/** Utilidades puras, sin conexión, para ejecutar comandos en un PTY. */
export class ShellCommand {
    /**
     * Separa la salida real del comando a partir del marcador que el shell imprime al terminar.
     *
     * El eco de la línea tecleada ya contiene el marcador seguido de `$?` sin resolver y llega casi
     * al instante; por eso se espera al marcador seguido de un número real.
     *
     * Para descartar ese eco no se reconstruye el texto tecleado (falla con prompts que intercalan
     * secuencias ANSI): se descarta la primera línea, que en un PTY siempre es el eco. Por eso el
     * comando y el marcador se escriben en una sola línea.
     *
     * @returns `null` si el comando aún no ha terminado.
     */
    static parseMarkerOutput(buffer: string, marker: string): ExecResult | null {
        const escapedMarker = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const match = new RegExp(`${escapedMarker}:(-?\\d+)`).exec(buffer)
        if (!match) {
            return null
        }

        const rawOutput = buffer.slice(0, match.index)
        const firstNewline = rawOutput.indexOf('\n')
        const withoutEcho = firstNewline === -1 ? rawOutput : rawOutput.slice(firstNewline + 1)
        return { output: stripAnsi(withoutEcho), exitCode: Number(match[1]) }
    }

    /**
     * Indica si el comando no se puede teclear tal cual seguido de `; echo marcador`: un comando
     * multilínea (heredoc), con un `# comentario` o terminado en `\` o `&`. Bash lee línea a línea
     * mientras ejecuta (sudo se tragaría las siguientes como contraseña), el comentario se come el
     * marcador y el heredoc no se cierra. Esos comandos se suben como script.
     */
    static needsScript(command: string): boolean {
        return /\n|#|\\\s*$|&\s*$/.test(command)
    }

    /** Línea que ejecuta un script subido, lo borra y conserva su código de salida para el marcador. */
    static runScriptLine(scriptPath: string): string {
        return `bash '${scriptPath}'; __mcp_rc=$?; rm -f '${scriptPath}'; (exit $__mcp_rc)`
    }
}
