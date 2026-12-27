/**
 * @file Clasificación del riesgo de los comandos y de las ediciones de archivos.
 */

import path from 'node:path'

export type RiskLevel = 'blocked' | 'high' | 'medium' | 'low'

/** Decide cuánto riesgo tiene una acción a partir de su texto. */
export class RiskClassifier {
    /**
     * Nunca se ejecutan, ni con aprobación humana. Se buscan en toda la línea, no solo al principio,
     * para atrapar comandos encadenados (`ls; rm -rf /`): ante la duda, bloquear de más es lo seguro.
     */
    static readonly #BLOCKED = [
        /\bdd\s+if=/,
        /\bmkfs(\.\w+)?\b/,
        /:\(\)\s*\{\s*:\|:\s*&\s*\}\s*;\s*:/, // bomba fork clásica
        />\s*\/dev\/sd[a-z]\b/,
    ]

    /** Piden aprobación con una confirmación más visible en el panel. */
    static readonly #HIGH_RISK = [
        /(^|[;&|\n])\s*sudo\b/,
        /systemctl\s+(stop|restart|disable)\b/,
        /\bkill\s+(-9|-KILL)\b/,
        /git\s+push\s+.*--force/,
        /\brm\s+-\w*r\w*f?\w*\s+\/etc/,
    ]

    /** Solo lectura o inspección, sin efectos secundarios. `env` con argumentos puede ejecutar otro comando. */
    static readonly #READ_ONLY = [
        /^\s*(ls|cat|pwd|whoami|ps|df|du|head|tail|grep|find|uname|id|date|echo|hostname|which)\b/,
        /^\s*env\s*$/,
    ]

    /** Lo que hace que un comando de lectura deje de serlo: redirecciones, sustituciones y las acciones de `find`. */
    static readonly #SIDE_EFFECTS = [/>/, /`/, /[$<]\(/, /\s-(delete|exec|execdir|ok|okdir|fls|fprint\w*)\b/]

    /** Redirecciones inofensivas, que no escriben en ningún archivo (`2>/dev/null`, `2>&1`). */
    static readonly #HARMLESS_REDIRECTS = /\d?>\s*\/dev\/null\b|\d>&\d/g

    /** Se comparan con la ruta normalizada; sin `^` para atrapar también rutas relativas (`../../etc/x`). */
    static readonly #CRITICAL_FILES = [/(^|\/)etc\//, /sudoers/, /nginx\.conf$/, /(^|\/)boot\//, /(^|\/)\.ssh\//]

    /** Prefijos que no cambian qué comando se ejecuta (`sudo rm …` sigue siendo `rm`). */
    static readonly #PREFIXES = ['sudo', 'command', 'exec', 'nice', 'nohup']

    /** Riesgo de un comando de shell. */
    static classifyCommand(command: string): RiskLevel {
        const trimmed = command.trim()
        if (RiskClassifier.#wipesRoot(trimmed) || RiskClassifier.#matches(RiskClassifier.#BLOCKED, trimmed)) {
            return 'blocked'
        }
        if (RiskClassifier.#matches(RiskClassifier.#HIGH_RISK, trimmed)) {
            return 'high'
        }
        if (RiskClassifier.#isReadOnly(trimmed)) {
            return 'low'
        }
        return 'medium'
    }

    /** Riesgo de editar un archivo: alto para los archivos críticos del sistema. */
    static classifyFileEdit(filePath: string): RiskLevel {
        // `//etc/x` o `/./etc/x` son el mismo archivo que `/etc/x`.
        if (RiskClassifier.#matches(RiskClassifier.#CRITICAL_FILES, path.posix.normalize(filePath))) {
            return 'high'
        }
        return 'medium'
    }

    /**
     * Detecta un `rm` recursivo sobre la raíz en cualquiera de sus formas (`rm -rf /`, `rm -r -f /*`,
     * `sudo rm -R /`, `rm --no-preserve-root …`), en cualquier comando de la línea.
     */
    static #wipesRoot(command: string): boolean {
        for (const segment of command.split(/[;&|\n]+/)) {
            const tokens = segment.trim().split(/\s+/).map((token) => token.replace(/['"]/g, ''))
            while (tokens.length > 0 && RiskClassifier.#PREFIXES.includes(tokens[0])) {
                tokens.shift()
            }
            if (path.posix.basename(tokens[0] ?? '') !== 'rm') {
                continue
            }
            const args = tokens.slice(1)
            if (args.includes('--no-preserve-root')) {
                return true
            }
            const recursive = args.some((arg) => arg === '--recursive' || /^-[^-]*[rR]/.test(arg))
            if (recursive && args.some((arg) => /^\/+\*?$/.test(arg))) {
                return true
            }
        }
        return false
    }

    /** Indica si todos los comandos de la línea son de lectura y ninguno escribe ni ejecuta otra cosa. */
    static #isReadOnly(command: string): boolean {
        const line = command.replace(RiskClassifier.#HARMLESS_REDIRECTS, '')
        if (RiskClassifier.#matches(RiskClassifier.#SIDE_EFFECTS, line)) {
            return false
        }
        const segments = line.split(/[;&|\n]+/).filter((segment) => segment.trim())
        return segments.length > 0 && segments.every((segment) => RiskClassifier.#matches(RiskClassifier.#READ_ONLY, segment))
    }

    static #matches(patterns: RegExp[], text: string): boolean {
        return patterns.some((pattern) => pattern.test(text))
    }
}
