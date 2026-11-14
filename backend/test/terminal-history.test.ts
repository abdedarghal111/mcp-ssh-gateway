/**
 * @file Tests de `TerminalHistory`: acumula la salida y recorta la más antigua por líneas enteras.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TerminalHistory } from '../ssh/terminal-history.ts'

test('acumula los fragmentos mientras no pasa del límite', () => {
    const history = new TerminalHistory(100)
    history.append('uno\n')
    history.append('dos\n')
    assert.equal(history.text, 'uno\ndos\n')
})

test('al pasar del límite descarta lo más antiguo y empieza en una línea entera', () => {
    const history = new TerminalHistory(10)
    history.append('primera\nsegunda\n')
    assert.equal(history.text, 'segunda\n')
})

test('sin saltos de línea se queda con el final', () => {
    const history = new TerminalHistory(4)
    history.append('abcdefgh')
    assert.equal(history.text, 'efgh')
})
