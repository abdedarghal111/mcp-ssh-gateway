/**
 * @file Tipos que comparten el panel y el backend: pendientes, sesiones y mensajes del WebSocket.
 */

/** Nivel de riesgo que el backend asigna a cada acción. */
export type RiskLevel = 'blocked' | 'high' | 'medium' | 'low'

/** Tipo de acción que la IA ha pedido. */
export type PendingType =
    | 'session_request'
    | 'join_session'
    | 'close_session'
    | 'connect_server'
    | 'disconnect_server'
    | 'run_command'
    | 'apply_file_edit'
    | 'ssh_connect'
    | 'read_file'
    | 'propose_file_edit'
    | 'install_key'

/** Decisión humana que se envía al backend para resolver un pendiente. */
export type Decision = 'approve' | 'deny' | 'approve-always'

/** Lo que ha pasado de verdad al ejecutar una acción aprobada. */
export interface Outcome {
    output?: string
    exitCode?: number | null
    error?: string
    finishedAt: number
    /** `false` indica un aviso de progreso, no el resultado: sigue en curso y se puede cancelar. Si falta, es final. */
    final?: boolean
}

/** Acción pedida por la IA, con la decisión humana y su resultado. */
export interface PendingItem {
    id: string
    type: PendingType
    /** Sesión a la que pertenece; falta en `request_access`, que aún no tiene sesión. */
    sessionId?: string
    /** Nombre real del tool MCP invocado: no depende de cómo describa la IA su intención. */
    tool: string
    host?: string
    detail: string
    diff?: string
    risk: RiskLevel
    requestedAt: number
    /** Solo refleja la decisión humana; lo ejecutado está en `outcome`. */
    status: 'pending' | 'approved' | 'denied' | 'expired'
    /** Por qué lo denegó el operador, si lo escribió; la IA lo recibe. */
    denyReason?: string
    outcome?: Outcome
}

/** Estado de una sesión según el backend. */
export type SessionStatus = 'active' | 'closed'

/** Sesión de acceso, abierta por la IA con `request_access` o por el operador desde el panel. */
export interface Session {
    id: string
    reason: string
    host: string
    status: SessionStatus
    createdAt: number
    expiresAt: number
    callsRemaining: number
    lastUsedAt: number
    closedAt?: number
    closedReason?: 'closed_by_tool' | 'closed_by_operator' | 'expired'
}

/** Mensaje recibido por el WebSocket. */
export interface WsMessage {
    type: string
    payload: unknown
}

/** Foto completa del estado que el backend envía al conectar. */
export interface GatewaySnapshot {
    pending: PendingItem[]
    sessions: Session[]
    connections: { sessionId: string; host: string; waitingForSudo: boolean }[]
}

/** Quien pinta la terminal de una sesión: recibe los bytes nuevos y, al abrirse, el historial. */
export interface TerminalListener {
    write: (chunk: string) => void
    /** Sustituye lo que se veía por el historial que guarda el backend. */
    replace: (history: string) => void
}
