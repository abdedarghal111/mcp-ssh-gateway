/**
 * @file Registro de auditoría en SQLite de todo lo que la IA pide y de lo que se decide.
 */

import crypto from 'node:crypto'
import Database from 'better-sqlite3'

/** Tool MCP que originó la línea. */
export type AuditAction =
    | 'request_access'
    | 'close_session'
    | 'connect_server'
    | 'disconnect_server'
    | 'run_command'
    | 'read_file'
    | 'propose_file_edit'
    | 'apply_file_edit'

/** Una línea del registro. El token de sesión se guarda solo como hash. */
export interface AuditEntry {
    sessionToken?: string
    actionType: AuditAction
    detail: string
    riskLevel?: string
    approved?: boolean
    result: string
}

/** Escribe cada acción en la tabla `audit_log`. */
export class AuditLog {
    readonly #insert: Database.Statement

    /** @param dbPath Ruta absoluta del archivo SQLite; se crea si no existe. */
    constructor(dbPath: string) {
        const db = new Database(dbPath)
        db.exec(`
            CREATE TABLE IF NOT EXISTS audit_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                session_token_hash TEXT,
                action_type TEXT NOT NULL,
                detail TEXT,
                risk_level TEXT,
                approved INTEGER,
                result TEXT
            )
        `)
        this.#insert = db.prepare(`
            INSERT INTO audit_log (timestamp, session_token_hash, action_type, detail, risk_level, approved, result)
            VALUES (@timestamp, @sessionTokenHash, @actionType, @detail, @riskLevel, @approved, @result)
        `)
    }

    /** Hash corto del token, para relacionar líneas de una misma sesión sin guardar el token. */
    static hashToken(token: string): string {
        return crypto.createHash('sha256').update(token).digest('hex').slice(0, 16)
    }

    record(entry: AuditEntry): void {
        let approved: number | null = null
        if (entry.approved !== undefined) {
            approved = entry.approved ? 1 : 0
        }
        this.#insert.run({
            timestamp: new Date().toISOString(),
            sessionTokenHash: entry.sessionToken ? AuditLog.hashToken(entry.sessionToken) : null,
            actionType: entry.actionType,
            detail: entry.detail,
            riskLevel: entry.riskLevel ?? null,
            approved,
            result: entry.result,
        })
    }
}
