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

/** Cómo se reconoce el final de los comandos en una terminal ya preparada. */
export type ShellMode = 'hooks' | 'markers'

/** Utilidades puras, sin conexión, para ejecutar comandos en un PTY. */
export class ShellCommand {
    /** Número de las secuencias OSC propias: xterm no pinta las que no conoce, así que no se ven. */
    static readonly #OSC = '5379'
    static readonly #ESC = '\x1b'
    static readonly #BEL = '\x07'

    /**
     * Línea que prepara la terminal al abrirla: quita los paginadores (`less` la dejaría esperando
     * teclas) y, si el shell es bash 4.4 o posterior, instala las marcas invisibles: `PS0` emite la de
     * inicio antes de ejecutar cada comando y `PROMPT_COMMAND` la de fin con su código de salida. En
     * otro shell emite una marca invisible que pide seguir con los marcadores visibles.
     * @param nonce Código aleatorio de la conexión, que distingue estas marcas de cualquier otra.
     */
    static setupLine(nonce: string): string {
        const mark = `\\033]${ShellCommand.#OSC};${nonce}`
        return 'export PAGER=cat GIT_PAGER=cat SYSTEMD_PAGER=cat MANPAGER=cat; '
            + 'case "$BASH_VERSION" in 4.[4-9]*|[5-9]*|[1-9][0-9]*) '
            + `PS0='\\e]${ShellCommand.#OSC};${nonce};s\\a'; `
            + `PROMPT_COMMAND="printf '${mark};e;%s\\007' \\$?\${PROMPT_COMMAND:+;$PROMPT_COMMAND}";; `
            + `*) printf '${mark};old\\007';; esac`
    }

    /**
     * Reconoce el final de la preparación: la marca de fin de `PROMPT_COMMAND` si bash instaló las
     * marcas, o la que pide seguir con los marcadores visibles.
     * @returns `null` si aún no ha terminado.
     */
    static parseSetup(buffer: string, nonce: string): ShellMode | null {
        const prefix = `${ShellCommand.#ESC}]${ShellCommand.#OSC};${nonce};`
        if (buffer.includes(`${prefix}old${ShellCommand.#BEL}`)) {
            return 'markers'
        }
        return new RegExp(`${ShellCommand.#escape(prefix)}e;-?\\d+${ShellCommand.#BEL}`).test(buffer) ? 'hooks' : null
    }

    /**
     * Separa la salida real de un comando tecleado tal cual, con las marcas invisibles: lo que hay
     * entre la marca de inicio (`PS0`) y la de fin (`PROMPT_COMMAND`) que llega después.
     * @returns `null` si el comando aún no ha terminado.
     */
    static parseHookOutput(buffer: string, nonce: string): ExecResult | null {
        const prefix = `${ShellCommand.#ESC}]${ShellCommand.#OSC};${nonce};`
        const startMark = `${prefix}s${ShellCommand.#BEL}`
        const start = buffer.indexOf(startMark)
        if (start === -1) {
            return null
        }
        const from = start + startMark.length
        const end = new RegExp(`${ShellCommand.#escape(prefix)}e;(-?\\d+)${ShellCommand.#BEL}`).exec(buffer.slice(from))
        if (!end) {
            return null
        }
        return { output: stripAnsi(buffer.slice(from, from + end.index)), exitCode: Number(end[1]) }
    }

    /**
     * Línea con marcadores visibles, para los shells sin marcas invisibles: imprime un marcador de
     * inicio, ejecuta el comando e imprime el de fin con su código de salida. El de inicio va partido entre comillas (`"…""_START"`), así que solo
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
        const end = new RegExp(`${ShellCommand.#escape(marker)}:(-?\\d+)`).exec(buffer)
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

    /** Escapa un texto para usarlo literal dentro de una expresión regular. */
    static #escape(text: string): string {
        return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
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
