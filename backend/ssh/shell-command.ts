/**
 * @file Cómo se teclea un comando en la terminal compartida y cómo se reconoce cuándo ha terminado.
 */

import { execFileSync } from 'node:child_process'
import stripAnsi from 'strip-ansi'

/** Salida real de un comando y su código de salida. */
export interface ExecResult {
    output: string
    exitCode: number | null
}

/** Utilidades puras, sin conexión, para ejecutar comandos en un PTY. */
export class ShellCommand {
    /**
     * Línea que se teclea: imprime un marcador de inicio, ejecuta el comando e imprime el de fin con
     * su código de salida. El de inicio va partido entre comillas (`"…""_START"`), así que solo
     * aparece entero cuando lo imprime `echo`, nunca en el eco de la línea tecleada.
     */
    static typedLine(command: string, marker: string): string {
        return `echo "${marker}""_START"; ${command}; echo "${marker}:$?"`
    }

    /**
     * Separa la salida real del comando: lo que hay entre la línea del marcador de inicio y el
     * marcador de fin seguido de un número. Así da igual lo que llegue antes (el eco de la línea
     * tecleada, partido por la terminal si es larga, o los restos de un comando cancelado).
     *
     * El eco de la línea tecleada contiene el marcador de fin seguido de `$?` sin resolver; por eso se
     * espera al marcador seguido de un número real.
     *
     * @returns `null` si el comando aún no ha terminado.
     */
    static parseMarkerOutput(buffer: string, marker: string): ExecResult | null {
        const escapedMarker = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const end = new RegExp(`${escapedMarker}:(-?\\d+)`).exec(buffer)
        if (!end) {
            return null
        }
        const start = buffer.indexOf(`${marker}_START`)
        const startLineEnd = start === -1 ? -1 : buffer.indexOf('\n', start)
        if (startLineEnd === -1 || startLineEnd > end.index) {
            return null
        }
        return { output: stripAnsi(buffer.slice(startLineEnd + 1, end.index)), exitCode: Number(end[1]) }
    }

    /**
     * Indica si el comando no se puede teclear tal cual seguido de `; echo marcador`: un comando
     * multilínea (heredoc), con un `# comentario` o terminado en `\`, `&`, `|` o `;`. Bash lee línea
     * a línea mientras ejecuta (sudo se tragaría las siguientes como contraseña), el comentario se
     * come el marcador y el heredoc no se cierra. Tampoco una línea que, con el marcador detrás, bash
     * no sabe leer entera (comillas sin cerrar, un `do` sin `done`): se quedaría esperando más
     * líneas y el marcador no llegaría nunca. Esos comandos se suben como script, donde un error de
     * sintaxis termina con su código de salida en lugar de colgar la terminal.
     */
    static needsScript(command: string): boolean {
        return /\n|#|\\\s*$|[&|;]\s*$/.test(command) || !ShellCommand.#parses(ShellCommand.typedLine(command, 'marcador'))
    }

    /**
     * Contenido del script: lo primero que hace es borrarse, así no queda en el servidor aunque se
     * cancele con Ctrl+C (bash ya lo tiene abierto y sigue leyéndolo).
     */
    static scriptContent(command: string): string {
        return `rm -f -- "$0"\n${command}\n`
    }

    /** Línea que ejecuta un script subido; su código de salida es el del comando. */
    static runScriptLine(scriptPath: string): string {
        return `bash '${scriptPath}'`
    }

    /** Comprueba con el bash local (`-n`: solo lee, no ejecuta nada) que la línea es completa y válida. */
    static #parses(line: string): boolean {
        try {
            execFileSync('bash', ['-n', '-c', line], { stdio: 'ignore' })
            return true
        } catch (err) {
            // Sin bash en esta máquina no se puede comprobar: se teclea tal cual, como antes.
            return (err as NodeJS.ErrnoException).code === 'ENOENT'
        }
    }
}
