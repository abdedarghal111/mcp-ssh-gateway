/**
 * @file Ediciones de archivos propuestas: genera el diff y las guarda hasta que se aplican.
 */

import crypto from 'node:crypto'
import { createTwoFilesPatch } from 'diff'

/** Edición propuesta que espera a `apply_file_edit`. */
export interface StagedEdit {
    id: string
    path: string
    diff: string
    newContent: string
    proposedAt: number
}

/** Guarda las ediciones propuestas con su diff unificado. */
export class DiffEngine {
    readonly #staged = new Map<string, StagedEdit>()

    /** Genera el diff entre el contenido actual y el propuesto y deja la edición preparada. */
    propose(remotePath: string, oldContent: string, newContent: string): StagedEdit {
        const diff = createTwoFilesPatch(remotePath, remotePath, oldContent, newContent, undefined, undefined, {
            context: 3,
        })
        const edit: StagedEdit = { id: crypto.randomUUID(), path: remotePath, diff, newContent, proposedAt: Date.now() }
        this.#staged.set(edit.id, edit)
        return edit
    }

    get(id: string): StagedEdit | undefined {
        return this.#staged.get(id)
    }

    /** Olvida una edición, normalmente después de aplicarla. */
    clear(id: string): void {
        this.#staged.delete(id)
    }
}
