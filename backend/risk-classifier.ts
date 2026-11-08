/**
 * @file Clasificación del riesgo de los comandos y de las ediciones de archivos.
 */

export type RiskLevel = 'blocked' | 'high' | 'medium' | 'low'

/** Decide cuánto riesgo tiene una acción a partir de su texto. */
export class RiskClassifier {
    /**
     * Nunca se ejecutan, ni con aprobación humana. Se buscan en toda la línea, no solo al principio,
     * para atrapar comandos encadenados (`ls; rm -rf /`): ante la duda, bloquear de más es lo seguro.
     */
    static readonly #BLOCKED = [
        /rm\s+(-\w*r\w*f\w*|-\w*f\w*r\w*)\s+\/(\s|$)/, // rm -rf / (o -fr /)
        /\bdd\s+if=/,
        /\bmkfs(\.\w+)?\b/,
        /:\(\)\s*\{\s*:\|:\s*&\s*\}\s*;\s*:/, // bomba fork clásica
        />\s*\/dev\/sd[a-z]\b/,
    ]

    /** Piden aprobación con una confirmación más visible en el panel. */
    static readonly #HIGH_RISK = [
        /^\s*sudo\b/,
        /systemctl\s+(stop|restart|disable)\b/,
        /\bkill\s+(-9|-KILL)\b/,
        /git\s+push\s+.*--force/,
        /\brm\s+-\w*r\w*f?\w*\s+\/etc/,
    ]

    /** Solo lectura o inspección, sin efectos secundarios. */
    static readonly #READ_ONLY = [
        /^\s*(ls|cat|pwd|whoami|ps|df|du|head|tail|grep|find|uname|id|date|echo|hostname|which|env)\b/,
    ]

    static readonly #CRITICAL_FILES = [/^\/etc\//, /sudoers/, /nginx\.conf$/, /^\/boot\//, /^\/root\/\.ssh\//]

    /** Riesgo de un comando de shell. */
    static classifyCommand(command: string): RiskLevel {
        const trimmed = command.trim()
        if (RiskClassifier.#matches(RiskClassifier.#BLOCKED, trimmed)) {
            return 'blocked'
        }
        if (RiskClassifier.#matches(RiskClassifier.#HIGH_RISK, trimmed)) {
            return 'high'
        }
        if (RiskClassifier.#matches(RiskClassifier.#READ_ONLY, trimmed)) {
            return 'low'
        }
        return 'medium'
    }

    /** Riesgo de editar un archivo: alto para los archivos críticos del sistema. */
    static classifyFileEdit(path: string): RiskLevel {
        if (RiskClassifier.#matches(RiskClassifier.#CRITICAL_FILES, path)) {
            return 'high'
        }
        return 'medium'
    }

    static #matches(patterns: RegExp[], text: string): boolean {
        return patterns.some((pattern) => pattern.test(text))
    }
}
