/**
 * @file Configuración del gateway: puertos, límites de las sesiones y tiempos de espera.
 */

/** Valores que se pueden ajustar; los que falten toman el valor por defecto. */
export interface ConfigOptions {
    /** Interfaz en la que escucha; por defecto solo la propia máquina. */
    host: string
    port: number
    sessionTimeoutMs: number
    sessionMaxCalls: number
    sessionInactivityMs: number
    approvalTimeoutMs: number
    auditDbPath: string
}

/** Configuración inmutable del gateway. */
export class Config implements ConfigOptions {
    static readonly DEFAULTS: ConfigOptions = {
        host: '127.0.0.1',
        port: 4000,
        sessionTimeoutMs: 30 * 60_000,
        sessionMaxCalls: 50,
        sessionInactivityMs: 10 * 60_000,
        approvalTimeoutMs: 5 * 60_000,
        auditDbPath: './audit.db',
    }

    readonly host: string
    readonly port: number
    readonly sessionTimeoutMs: number
    readonly sessionMaxCalls: number
    readonly sessionInactivityMs: number
    readonly approvalTimeoutMs: number
    readonly auditDbPath: string

    constructor(options: Partial<ConfigOptions> = {}) {
        const defaults = Config.DEFAULTS
        this.host = options.host ?? defaults.host
        this.port = options.port ?? defaults.port
        this.sessionTimeoutMs = options.sessionTimeoutMs ?? defaults.sessionTimeoutMs
        this.sessionMaxCalls = options.sessionMaxCalls ?? defaults.sessionMaxCalls
        this.sessionInactivityMs = options.sessionInactivityMs ?? defaults.sessionInactivityMs
        this.approvalTimeoutMs = options.approvalTimeoutMs ?? defaults.approvalTimeoutMs
        this.auditDbPath = options.auditDbPath ?? defaults.auditDbPath
    }

    /**
     * Lee la configuración de las variables de entorno (ver `backend/.env.example`).
     * Una variable vacía o que no sea un número positivo deja el valor por defecto.
     */
    static fromEnv(env: NodeJS.ProcessEnv = process.env): Config {
        return new Config({
            host: env.HOST || undefined,
            port: Config.#positive(env.PORT),
            sessionTimeoutMs: Config.#positive(env.SESSION_TIMEOUT_MS),
            sessionMaxCalls: Config.#positive(env.SESSION_MAX_CALLS),
            sessionInactivityMs: Config.#positive(env.SESSION_INACTIVITY_MS),
            approvalTimeoutMs: Config.#positive(env.APPROVAL_TIMEOUT_MS),
            auditDbPath: env.AUDIT_DB_PATH || undefined,
        })
    }

    /** Número positivo de una variable de entorno, o `undefined` para usar el valor por defecto. */
    static #positive(raw: string | undefined): number | undefined {
        const value = Number(raw)
        if (!raw || !Number.isFinite(value) || value <= 0) {
            return undefined
        }
        return value
    }
}
