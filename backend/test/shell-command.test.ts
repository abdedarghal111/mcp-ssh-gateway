/**
 * @file Tests de `ShellCommand`: separar la salida real del marcador y decidir cuándo subir un script.
 *
 * Los búferes imitan la forma real: el eco de la línea tecleada, el marcador de inicio que imprime
 * `echo`, la salida del comando y el marcador de fin con su código de salida.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ShellCommand } from '../ssh/shell-command.ts'

const ESC = String.fromCharCode(27)

/** Lo que llega del PTY al ejecutar un comando: eco, marcador de inicio, salida y marcador de fin. */
function screen(command: string, marker: string, output: string, exitCode: number): string {
    return `${ShellCommand.typedLine(command, marker)}\r\n${marker}_START\r\n${output}${marker}:${exitCode}\r\n`
}

test('typedLine no contiene el marcador de inicio entero, solo partido entre comillas', () => {
    const line = ShellCommand.typedLine('ls', '__MCP_DONE_x__')
    assert.equal(line.includes('__MCP_DONE_x___START'), false)
    assert.match(line, /; ls; /)
})

test('parseMarkerOutput devuelve null si el marcador aún no ha llegado', () => {
    assert.equal(ShellCommand.parseMarkerOutput('total 32\ndrwx------ ...\n', '__MCP_DONE_abc__'), null)
})

test('parseMarkerOutput separa la salida real del marcador y extrae el código de salida', () => {
    const marker = '__MCP_DONE_abc123__'
    const buffer = screen('ls -la', marker, 'total 32\r\ndrwx------ 2 user user 4096 ene  1 00:00 .\r\n', 0)
    const result = ShellCommand.parseMarkerOutput(buffer, marker)
    assert.ok(result)
    assert.equal(result.exitCode, 0)
    assert.match(result.output, /total 32/)
    assert.doesNotMatch(result.output, /MCP_DONE/)
    assert.doesNotMatch(result.output, /ls -la/, 'la línea tecleada no debería quedar en la salida')
})

test('parseMarkerOutput reconoce códigos de salida distintos de 0', () => {
    const marker = '__MCP_DONE_xyz__'
    assert.equal(ShellCommand.parseMarkerOutput(screen('cat x', marker, 'cat: no existe\r\n', 1), marker)?.exitCode, 1)
})

test('parseMarkerOutput limpia los códigos ANSI de la salida', () => {
    const marker = '__MCP_DONE_ansi__'
    const result = ShellCommand.parseMarkerOutput(screen('ls', marker, `${ESC}[01;34mcarpeta${ESC}[0m\r\n`, 0), marker)
    assert.ok(result)
    assert.equal(result.output.includes(ESC), false)
    assert.match(result.output, /carpeta/)
})

test('si solo ha llegado el eco de la línea tecleada, no resuelve', () => {
    const marker = '__MCP_DONE_mismochunk__'
    assert.equal(ShellCommand.parseMarkerOutput(`${ShellCommand.typedLine('whoami', marker)}\r\n`, marker), null, 'falta la ejecución real')
})

test('si llega el fin pero aún no la línea del inicio, no resuelve', () => {
    const marker = '__MCP_DONE_orden__'
    assert.equal(ShellCommand.parseMarkerOutput(`${marker}_START`, marker), null)
})

test('funciona aunque la línea tecleada vaya precedida de un prompt con secuencias ANSI', () => {
    const marker = '__MCP_DONE_prompt__'
    const prompt = `${ESC}[?2004h${ESC}]0;user@host: ~${String.fromCharCode(7)}user@host:~$ `
    const result = ShellCommand.parseMarkerOutput(prompt + screen('pwd', marker, `${ESC}[?2004l\r/home/user\r\n`, 0), marker)
    assert.ok(result)
    assert.equal(result.exitCode, 0)
    assert.match(result.output, /\/home\/user/)
    assert.doesNotMatch(result.output, /pwd/)
})

test('el eco partido por la terminal (línea larga) no se cuela en la salida', () => {
    const marker = '__MCP_DONE_9cf87555c__'
    const typed = ShellCommand.typedLine('ls -a ~ | grep -c algo', marker)
    const wrapped = `${typed.slice(0, 60)}\r${typed.slice(60)}`
    const buffer = `user@host:~$ ${wrapped}\r\n${marker}_START\r\n0\r\n${marker}:0\r\n`
    assert.equal(ShellCommand.parseMarkerOutput(buffer, marker)?.output.trim(), '0')
})

test('los restos de un comando cancelado antes no se cuelan en la salida', () => {
    const marker = '__MCP_DONE_tras_cancelar__'
    const leftovers = '^C\r\nuser@host:~$ \r\n'
    const result = ShellCommand.parseMarkerOutput(leftovers + screen('echo hola', marker, 'hola\r\n', 0), marker)
    assert.equal(result?.output.trim(), 'hola')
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

test("needsScript: lo que acaba en ';', '|', '&&' o '||' va por script", () => {
    for (const command of ['ls;', 'ls |', 'ls &&', 'ls ||']) {
        assert.equal(ShellCommand.needsScript(command), true, command)
    }
})

test('needsScript: lo que bash no sabe leer entero va por script en vez de colgar la terminal', () => {
    assert.equal(ShellCommand.needsScript('echo "sin cerrar'), true)
    assert.equal(ShellCommand.needsScript("echo 'sin cerrar"), true)
    assert.equal(ShellCommand.needsScript('for i in 1 2; do echo $i'), true)
    assert.equal(ShellCommand.needsScript('if true; then echo si'), true)
    assert.equal(ShellCommand.needsScript('for i in 1 2; do echo $i; done'), false)
})

test('scriptContent borra el script antes de ejecutar el comando', () => {
    assert.equal(ShellCommand.scriptContent('sudo apt update'), 'rm -f -- "$0"\nsudo apt update\n')
})
