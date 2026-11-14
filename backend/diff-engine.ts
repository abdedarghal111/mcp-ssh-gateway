/**
 * @file Ediciones de archivos propuestas: genera el diff y las guarda hasta que se aplican.
 */

import crypto from 'node:crypto'
import { createTwoFilesPatch } from 'diff'

/** Sesión y servidor en los que se propuso una edición. */
export interface EditOwner {
    sessionId: string
    host: string
}

/** Edición propuesta que espera a `apply_file_edit`. */
export interface StagedEdit extends EditOwner {
    id: string
    path: string
    diff: string
    newContent: string
    /** Huella del contenido sobre el que se calculó el diff, para no pisar cambios posteriores. */
    originalHash: string
    proposedAt: number
}

/** Guarda las ediciones propuestas con su diff unificado. */
export class DiffEngine {
    readonly #staged = new Map<string, StagedEdit>()

    /** Huella de un contenido, para comparar sin guardar el archivo original entero. */
    static hash(content: string): string {
        return crypto.createHash('sha256').update(content).digest('hex')
    }

    /** Genera el diff entre el contenido actual y el propuesto y deja la edición preparada. */
    propose(owner: EditOwner, remotePath: string, oldContent: string, newContent: string): StagedEdit {
        const diff = createTwoFilesPatch(remotePath, remotePath, oldContent, newContent, undefined, undefined, {
            context: 3,
        })
        const edit: StagedEdit = {
            id: crypto.randomUUID(),
            sessionId: owner.sessionId,
            host: owner.host,
            path: remotePath,
            diff,
            newContent,
            originalHash: DiffEngine.hash(oldContent),
            proposedAt: Date.now(),
        }
        this.#staged.set(edit.id, edit)
        return edit
    }

    /** Devuelve la edición solo si se propuso en esa misma sesión y servidor. */
    get(id: string, owner: EditOwner): StagedEdit | undefined {
        const edit = this.#staged.get(id)
        if (!edit || edit.sessionId !== owner.sessionId || edit.host !== owner.host) {
            return undefined
        }
        return edit
    }

    /** Olvida una edición, normalmente después de aplicarla. */
    clear(id: string): void {
        this.#staged.delete(id)
    }

    /** Olvida todas las ediciones de una sesión, p. ej. al cerrarse. */
    clearSession(sessionId: string): void {
        for (const edit of this.#staged.values()) {
            if (edit.sessionId === sessionId) {
                this.#staged.delete(edit.id)
            }
        }
    }
}
