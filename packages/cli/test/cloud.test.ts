import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('CLI verifies a named token, confines it to its host, lists games and revokes on logout', async (t) => {
  const bin = fileURLToPath(new URL('../bin/mdeck.mjs', import.meta.url))
  const home = await mkdtemp(join(tmpdir(), 'mdeck-account-'))
  const token = 'md_live_' + 'a'.repeat(48)
  const requests: string[] = []
  const server = createServer((req, res) => {
    assert.equal(req.headers.authorization, 'Bearer ' + token)
    requests.push(`${req.method} ${req.url}`)
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ account: { handle: 'developer' }, games: [{ id: 'orbit', version: '1.0.0' }] }))
  })
  t.after(async () => {
    server.close()
    await rm(home, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const host = `http://127.0.0.1:${address.port}`
  const run = (...args: string[]) =>
    promisify(execFile)(process.execPath, [bin, ...args], {
      env: { ...process.env, HOME: home, MDECK_API_TOKEN: '' },
    })
  const file = join(home, '.mdeck', 'auth.json')
  assert.match((await run('login', '--host', host, '--token', token)).stdout, /@developer/)
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert.match((await run('whoami')).stdout, /developer/)
  assert.match((await run('games')).stdout, /orbit/)
  await run('logout')
  await assert.rejects(stat(file), { code: 'ENOENT' })
  assert.deepEqual(requests, [
    'GET /api/v1/auth/me',
    'GET /api/v1/auth/me',
    'GET /api/v1/studio/games',
    'POST /api/v1/auth/logout',
  ])
  // Unauthenticated CLI errors guide both MCP and CLI users.
  await assert.rejects(run('whoami'), /mdeck_login_url[\s\S]*mdeck login/)
})
