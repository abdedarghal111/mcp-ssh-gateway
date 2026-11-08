/**
 * @file Tests de `ShellCommand`: separar la salida real del marcador y decidir cuándo subir un script.
 *
 * Los búferes imitan la forma real: comando y marcador se teclean en una sola línea, así que la
 * primera línea del búfer siempre es ese eco y se descarta entera.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ShellCommand } from '../ssh/shell-command.ts'

const ESC = String.fromCharCode(27)

test('parseMarkerOutput devuelve null si el marcador aún no ha llegado', () => {
    assert.equal(ShellCommand.parseMarkerOutput('total 32\ndrwx------ ...\n', '__MCP_DONE_abc__'), null)
})

test('parseMarkerOutput separa la salida real del marcador y extrae el código de salida', () => {
    const marker = '__MCP_DONE_abc123__'
    const buffer = `ls -la; echo "${marker}:$?"\r\ntotal 32\r\ndrwx------ 2 user user 4096 ene  1 00:00 .\r\n${marker}:0\r\n`
    const result = ShellCommand.parseMarkerOutput(buffer, marker)
    assert.ok(result)
    assert.equal(result.exitCode, 0)
    assert.match(result.output, /total 32/)
    assert.doesNotMatch(result.output, /MCP_DONE/)
    assert.doesNotMatch(result.output, /ls -la/, 'la línea tecleada no debería quedar en la salida')
})

test('parseMarkerOutput reconoce códigos de salida distintos de 0', () => {
    const marker = '__MCP_DONE_xyz__'
    const buffer = `cat archivo-inexistente; echo "${marker}:$?"\r\ncat: no existe\r\n${marker}:1\r\n`
    assert.equal(ShellCommand.parseMarkerOutput(buffer, marker)?.exitCode, 1)
})

test('parseMarkerOutput limpia los códigos ANSI de la salida', () => {
    const marker = '__MCP_DONE_ansi__'
    const buffer = `ls; echo "${marker}:$?"\r\n${ESC}[01;34mcarpeta${ESC}[0m\r\n${marker}:0\r\n`
    const result = ShellCommand.parseMarkerOutput(buffer, marker)
    assert.ok(result)
    assert.equal(result.output.includes(ESC), false)
    assert.match(result.output, /carpeta/)
})

test('parseMarkerOutput devuelve null si el marcador aparece sin número (aún no se ha ejecutado)', () => {
    const marker = '__MCP_DONE_sin_exit__'
    assert.equal(ShellCommand.parseMarkerOutput(`comando; echo "${marker}:$?"\r\nsalida rara\r\n`, marker), null)
})

test("la línea tecleada (con el '$?' literal) se descarta entera, no solo el '$?'", () => {
    const marker = '__MCP_DONE_eco__'
    const buffer = `whoami; echo "${marker}:$?"\r\nabderra\r\n${marker}:0\r\n`
    const result = ShellCommand.parseMarkerOutput(buffer, marker)
    assert.ok(result)
    assert.equal(result.exitCode, 0)
    assert.match(result.output, /abderra/)
    assert.doesNotMatch(result.output, /\$\?/)
    assert.doesNotMatch(result.output, /whoami/)
})

test('si solo ha llegado el eco de la línea tecleada, no resuelve', () => {
    const marker = '__MCP_DONE_mismochunk__'
    assert.equal(ShellCommand.parseMarkerOutput(`whoami; echo "${marker}:$?"\r\n`, marker), null, 'falta la ejecución real')
})

test('funciona aunque la línea tecleada vaya precedida de un prompt con secuencias ANSI', () => {
    const marker = '__MCP_DONE_prompt__'
    const bracketedPasteOn = `${ESC}[?2004h`
    const setTitle = `${ESC}]0;user@host: ~${String.fromCharCode(7)}`
    const bracketedPasteOff = `${ESC}[?2004l`
    const buffer = `${bracketedPasteOn}${setTitle}user@host:~$ pwd; echo "${marker}:$?"\r\n${bracketedPasteOff}\r/home/user\r\n${marker}:0\r\n`
    const result = ShellCommand.parseMarkerOutput(buffer, marker)
    assert.ok(result)
    assert.equal(result.exitCode, 0)
    assert.match(result.output, /\/home\/user/)
    assert.doesNotMatch(result.output, /pwd/)
})

test('needsScript: los comandos normales de una línea se teclean tal cual', () => {
    assert.equal(ShellCommand.needsScript('ls -la /etc'), false)
    assert.equal(ShellCommand.needsScript('sudo ufw status && echo ok'), false)
})

test("needsScript: multilínea, comentario, '\\' o '&' final van por script", () => {
    assert.equal(ShellCommand.needsScript("sudo tee /x <<'EOF'\nhola\nEOF"), true)
    assert.equal(ShellCommand.needsScript('ls # listar'), true)
    assert.equal(ShellCommand.needsScript('echo a \\'), true)
    assert.equal(ShellCommand.needsScript('sleep 10 &'), true)
})
