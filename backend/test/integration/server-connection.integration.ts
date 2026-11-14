/**
 * @file Tests de integración de `ServerConnection` contra un servidor SSH real en Docker: contraseña,
 * claves, verificación del servidor, sudo, historial de la terminal y los casos que podían colgarla.
 *
 * Se lanzan con `pnpm test:integration`; sin Docker se saltan.
 */

import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ApprovalBus } from '../../approval-bus.ts'
import { HostAuth } from '../../host-auth.ts'
import { HostCache } from '../../host-cache.ts'
import { HostKeyMismatchError, type KnownHost } from '../../ssh/known-host.ts'
import { CancelledByOperatorError } from '../../ssh/running-task.ts'
import { ServerConnection } from '../../ssh/server-connection.ts'
import { SshKeyInstaller } from '../../ssh/ssh-key-installer.ts'
import { TestSshServer } from './test-ssh-server.ts'

/** Cómo responde la «persona» cuando se pide la contraseña SSH. */
type Answer = 'password' | 'password-and-key' | 'nothing'

/** Piezas nuevas para cada prueba, con su propia caché y carpeta de claves. */
class Fixture {
    readonly approvals = new ApprovalBus(10_000)
    readonly hostAuth = new HostAuth(this.approvals)
    readonly hostCache: HostCache
    readonly installer: SshKeyInstaller
    readonly profile: KnownHost
    /** Veces que se ha pedido la contraseña por el panel. */
    passwordRequests = 0

    constructor(server: TestSshServer, answer: Answer, dataDir = mkdtempSync(path.join(os.tmpdir(), 'mcp-gateway-it-'))) {
        this.hostCache = new HostCache(path.join(dataDir, 'hosts-cache.json'))
        this.installer = new SshKeyInstaller(this.approvals, path.join(dataDir, 'keys'))
        this.profile = this.hostCache.getOrCreate({ host: server.host, port: server.port, username: TestSshServer.USERNAME })
        this.approvals.on('pending:new', (action) => {
            if (action.type !== 'ssh_connect') {
                return
            }
            this.passwordRequests++
            // El aviso sale antes de que HostAuth empiece a esperar: se responde después, como la persona.
            if (answer !== 'nothing') {
                setImmediate(() => this.hostAuth.submitPassword(action.id, { password: TestSshServer.PASSWORD, saveKey: answer === 'password-and-key' }))
            }
        })
    }

    newClient(): ServerConnection {
        return new ServerConnection('sesion-test', this.profile, this.hostAuth, this.installer)
    }

    /** Conexión ya establecida con contraseña. */
    async connected(): Promise<ServerConnection> {
        const client = this.newClient()
        await client.connect()
        return client
    }
}

const docker = TestSshServer.available()

describe('ServerConnection contra un servidor SSH real', { skip: docker ? false : 'Docker no está disponible', timeout: 300_000 }, () => {
    const server = new TestSshServer()

    before(async () => {
        await server.start()
    })

    after(() => {
        server.stop()
    })

    test('conecta con la contraseña del panel y guarda la huella del servidor', async () => {
        const fixture = new Fixture(server, 'password')
        const client = await fixture.connected()
        try {
            assert.equal(client.authMethod, 'password')
            assert.equal(fixture.passwordRequests, 1)
            assert.match(fixture.profile.hostKey ?? '', /^SHA256:/)
            const result = await client.runCommand('whoami')
            assert.equal(result.exitCode, 0)
            assert.match(result.output, /tester/)
        } finally {
            client.disconnect()
        }
    })

    test('con «guardar clave» la siguiente conexión entra con la clave sin pedir nada', async () => {
        const dataDir = mkdtempSync(path.join(os.tmpdir(), 'mcp-gateway-it-'))
        const first = new Fixture(server, 'password-and-key', dataDir)
        const client = await first.connected()
        assert.equal(client.keyJustInstalled, true)
        client.disconnect()

        // Misma carpeta de datos: la caché ya tiene la clave y la huella.
        const second = new Fixture(server, 'nothing', dataDir)
        const again = await second.connected()
        try {
            assert.equal(again.authMethod, 'key')
            assert.equal(second.passwordRequests, 0)
        } finally {
            again.disconnect()
        }
    })

    test('si la clave del servidor cambia, rechaza la conexión', async () => {
        const fixture = new Fixture(server, 'password')
        fixture.profile.pinHostKey('SHA256:huella-de-otro-servidor')
        await assert.rejects(fixture.newClient().connect(), HostKeyMismatchError)
    })

    test('sudo avisa de que pide la contraseña y la persona la escribe en la terminal', async () => {
        const fixture = new Fixture(server, 'password')
        const client = await fixture.connected()
        try {
            const prompted = once(client, 'sudo-prompt')
            const run = client.runCommand('sudo -k; sudo whoami')
            await prompted
            assert.equal(client.waitingForSudo, true)
            assert.match(client.history, /\[sudo\] password for tester/)

            client.write(`${TestSshServer.PASSWORD}\n`)
            const result = await run
            assert.equal(result.exitCode, 0)
            assert.match(result.output, /root/)
            assert.equal(client.waitingForSudo, false)
            assert.doesNotMatch(client.history, new RegExp(TestSshServer.PASSWORD), 'sudo no hace eco de la contraseña')
        } finally {
            client.disconnect()
        }
    })

    test('el historial guarda lo que ha pasado en la terminal, con caracteres multibyte', async () => {
        const fixture = new Fixture(server, 'password')
        const client = await fixture.connected()
        try {
            const first = await client.runCommand('echo ñandú-1')
            const failed = await client.runCommand('echo ñandú-2; false')
            assert.equal(first.output.trim(), 'ñandú-1')
            assert.equal(failed.exitCode, 1)
            assert.match(client.history, /ñandú-1[\s\S]*ñandú-2/)
            assert.doesNotMatch(client.history, /MCP_DONE/, 'bash usa las marcas invisibles, no los marcadores visibles')
        } finally {
            client.disconnect()
        }
    })

    test('los comandos que bash no puede leer enteros terminan con error en vez de colgar la terminal', async () => {
        const fixture = new Fixture(server, 'password')
        const client = await fixture.connected()
        try {
            assert.equal((await client.runCommand('echo con-punto-y-coma;')).exitCode, 0)
            assert.notEqual((await client.runCommand('echo "sin cerrar')).exitCode, 0)
            assert.notEqual((await client.runCommand('for i in 1 2; do echo $i')).exitCode, 0)
            const after = await client.runCommand('echo sigue-viva')
            assert.match(after.output, /sigue-viva/)
        } finally {
            client.disconnect()
        }
    })

    test('un paginador no bloquea la terminal', async () => {
        const fixture = new Fixture(server, 'password')
        const client = await fixture.connected()
        try {
            await client.runCommand('cd "$(mktemp -d)" && git init -q && for i in $(seq 1 150); do git -c user.email=t@t -c user.name=t commit -q --allow-empty -m "c$i"; done')
            const log = await client.runCommand('git log --oneline')
            assert.equal(log.exitCode, 0)
            assert.equal(log.output.trim().split('\n').length, 150)
        } finally {
            client.disconnect()
        }
    })

    test('cancelar corta el comando, no deja el script en el servidor y la terminal sigue usable', async () => {
        const fixture = new Fixture(server, 'password')
        const client = await fixture.connected()
        try {
            const plain = client.runCommand('sleep 30', 'fila-1')
            setTimeout(() => client.cancelCurrentCommand('fila-1'), 500)
            await assert.rejects(plain, CancelledByOperatorError)

            // Con comentario va por script: tras cancelar no debe quedar ningún .mcp-gateway-cmd-*.
            const scripted = client.runCommand('sleep 30 # largo', 'fila-2')
            setTimeout(() => client.cancelCurrentCommand('fila-2'), 1000)
            await assert.rejects(scripted, CancelledByOperatorError)

            const leftovers = await client.runCommand('ls -a ~ | grep -c mcp-gateway-cmd')
            assert.equal(leftovers.output.trim(), '0')
        } finally {
            client.disconnect()
        }
    })

    test('desconectar mientras se espera la contraseña no deja ninguna conexión abierta', async () => {
        const fixture = new Fixture(server, 'nothing')
        const client = fixture.newClient()
        fixture.approvals.once('pending:new', (action) => {
            setImmediate(() => {
                client.disconnect()
                fixture.hostAuth.submitPassword(action.id, { password: TestSshServer.PASSWORD, saveKey: false })
            })
        })
        await assert.rejects(client.connect(), /se cerró mientras se establecía/)
        assert.equal(client.connected, false)
    })

    test('una conexión cerrada no se reabre sola', async () => {
        const fixture = new Fixture(server, 'password')
        const client = await fixture.connected()
        client.disconnect()
        await assert.rejects(client.runCommand('whoami'), /ya se cerró/)
        assert.equal(fixture.passwordRequests, 1)
    })

    test('salir del shell desde la terminal cierra la conexión y avisa', async () => {
        const fixture = new Fixture(server, 'password')
        const client = await fixture.connected()
        const closed = once(client, 'closed')
        client.write('exit\n')
        await closed
        assert.equal(client.connected, false)
    })

    test('readFile rechaza un archivo que no es UTF-8 y lee bien uno que sí', async () => {
        const fixture = new Fixture(server, 'password')
        const client = await fixture.connected()
        try {
            await client.runCommand("printf 'caf\\xe9\\n' > ~/latin1.txt && printf 'café\\n' > ~/utf8.txt")
            await assert.rejects(client.readFile('latin1.txt'), /no es un archivo de texto UTF-8/)
            assert.equal(await client.readFile('utf8.txt'), 'café\n')
        } finally {
            client.disconnect()
        }
    })
})
