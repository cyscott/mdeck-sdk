import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { homedir, hostname } from 'node:os'
import { basename, join } from 'node:path'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { readZip, validateArchive, formatValidationReport } from '../validator/src/index.ts'

export const publisher = 'https://mdeck.games'
const directory = join(homedir(), '.mdeck'),
  authPath = join(directory, 'auth.json')
function origin(host) {
  const url = new URL(host)
  if (
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw Error('Expected an HTTPS origin or localhost')
  return url.origin
}
async function credentials() {
  if (process.env.MDECK_API_TOKEN)
    return { host: origin(process.env.MDECK_HOST || publisher), token: process.env.MDECK_API_TOKEN, fromEnv: true }
  try {
    return JSON.parse(await readFile(authPath, 'utf8'))
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
}
const loginHint =
  'Call the MCP tool `mdeck_login_url` and open the returned URL in your browser, or run `mdeck login` in a terminal.'

async function request(auth, path, method = 'GET', value) {
  if (!auth) throw Error('Not signed in to MDeck. ' + loginHint)
  if (!/^md_live_[a-f0-9]{48}$/.test(auth.token)) throw Error('Invalid MDeck API token')
  const headers = { Authorization: 'Bearer ' + auth.token }
  let body = value
  if (value && !(value instanceof FormData)) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(value)
  }
  const response = await fetch(origin(auth.host) + '/api/v1' + path, { method, headers, body, redirect: 'error' })
  const result = await response.json()
  if (!response.ok)
    throw Object.assign(
      Error(`${response.status}: ${result.error} ${(result.qa?.reasons ?? result.details ?? []).join('; ')}`),
      { status: response.status },
    )
  return result
}
export async function api(path, method, value, host) {
  const auth = await credentials()
  if (auth && host && auth.host !== origin(host))
    throw Error('Sign in to that host first; credentials are scoped by origin')
  return request(auth, path, method, value)
}
export async function authStatus() {
  if (!(await credentials())) return { authenticated: false, instructions: loginHint }
  try {
    return { authenticated: true, account: (await api('/auth/me')).account }
  } catch (e) {
    if (e.status === 401)
      return {
        authenticated: false,
        instructions: 'Saved MDeck session expired or revoked. ' + loginHint,
      }
    throw e
  }
}
async function store(host, token) {
  const auth = { host: origin(host), token }
  const { account } = await request(auth, '/auth/me')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const temp = authPath + '.' + crypto.randomUUID()
  await writeFile(temp, JSON.stringify(auth) + '\n', { mode: 0o600, flag: 'wx' })
  try {
    await rename(temp, authPath)
  } finally {
    await rm(temp, { force: true })
  }
  return account
}
export async function logout() {
  const auth = await credentials()
  if (!auth) return
  if (auth.fromEnv) throw Error('Unset MDECK_API_TOKEN to sign out; revoke the device in your account.')
  try {
    await request(auth, '/auth/logout', 'POST')
  } catch (e) {
    if (e.status !== 401) throw e
  }
  await rm(authPath, { force: true })
}
let pendingLogin
export async function login({ host = process.env.MDECK_HOST || publisher, token, client = 'cli' } = {}) {
  host = origin(host)
  if (token) return store(host, token)
  if (pendingLogin) throw Error('A desktop login is already pending')
  const state = crypto.randomUUID(),
    server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = `127.0.0.1:${server.address().port}`,
    redirect_uri = `http://${address}/callback`
  const url =
    host +
    '/auth/desktop/start?' +
    new URLSearchParams({ redirect_uri, state, client, device_name: hostname().slice(0, 70) })
  let timer,
    used = false
  const done = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(Error('Login expired')), 300000)
    server.on('request', async (req, res) => {
      let u
      try {
        u = new URL(req.url, redirect_uri)
      } catch {
        return res.writeHead(400).end()
      }
      if (
        used ||
        req.headers.host !== address ||
        req.method !== 'GET' ||
        u.pathname !== '/callback' ||
        u.searchParams.get('state') !== state
      )
        return res.writeHead(403).end()
      used = true
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Referrer-Policy', 'no-referrer')
      try {
        const account = await store(host, u.searchParams.get('token'))
        res.end('Signed in to MDeck. You may close this tab.')
        resolve(account)
      } catch (e) {
        res.writeHead(400).end('Login failed')
        reject(e)
      }
    })
  }).finally(() => {
    clearTimeout(timer)
    server.close()
    pendingLogin = null
  })
  pendingLogin = done
  if (client === 'mcp') {
    server.unref()
    timer.unref()
    done.catch(() => {})
    return {
      url,
      instructions:
        'Open this URL on this device within five minutes. Approve access, then call mdeck_auth_status. Never paste tokens into chat.',
    }
  }
  console.error('Continue in your browser:', url)
  const launcher = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32' : 'xdg-open'
  const child = spawn(launcher, process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url], {
    stdio: 'ignore',
    detached: true,
  })
  child.on('error', () => {})
  child.unref()
  return done
}
export async function quality(path, out) {
  const { runQuality } = await import('../../scripts/qa-playtest.mjs')
  return runQuality({ path, out })
}
export function gamePath(id) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) throw Error('Invalid game ID')
  return '/studio/games/' + id
}
async function syncAssets(path, assets, host) {
  const results = []
  for (const { kind, name, data, caption } of assets) {
    const form = new FormData()
    form.append('kind', kind)
    form.append('file', new Blob([data]), name)
    if (caption) form.append('caption', caption)
    results.push((await api(path + '/assets', 'POST', form, host)).asset)
  }
  return results
}
async function artwork(options, cart = {}, files = new Map()) {
  const assets = []
  async function add(kind, path, embedded, caption) {
    if (!path && !embedded) return
    const name = basename(path || embedded),
      data = path ? await readFile(path) : files.get(embedded)
    if (!data || data.length > 4194304) throw Error(`Invalid artwork: ${name}`)
    assets.push({ kind, name, data, caption })
  }
  await add('cover', options.cover, cart.artwork)
  await add('label', options.label, cart.labelArtUrl || cart.label)
  if (options.screenshots) {
    for (const path of options.screenshots) await add('screenshot', path)
  } else
    for (const shot of cart.screenshots || [])
      await add('screenshot', null, shot.path || shot.url || shot, shot.caption)
  if (assets.filter((a) => a.kind === 'screenshot').length > 4) throw Error('Maximum four screenshots')
  return assets
}
export async function updateGame({ gameId, metadata = {}, ...options }) {
  const path = gamePath(gameId),
    assets = await artwork(options)
  const box = await api(path, 'PATCH', options.screenshots ? { ...metadata, screenshots: [] } : metadata)
  return { ...box, assets: await syncAssets(path, assets) }
}
const fields =
  'title subtitle tagline description genre category players releaseYear controls features boxAspect shellPreset shellHex shellAttenuationHex shellTransmission shellRoughness pcbHex accentHex labelCropY contentRating descriptors license websiteUrl sourceUrl'.split(
    ' ',
  )
export async function publishGame(path, options = {}) {
  const { readCartridge } = await import('../../scripts/qa-playtest.mjs')
  const bytes = await readCartridge(path, options.version),
    trc = await validateArchive(bytes)
  if (!trc.passed) throw Error(formatValidationReport(trc))
  const files = new Map((await readZip(bytes)).map((f) => [f.path, f.data]))
  if (
    [...files.keys()].some((path) =>
      /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|id_rsa|auth\.json|[^/]+\.(?:pem|key))$/i.test(path),
    )
  )
    throw Error('Remove private configuration files from the stage')
  const descriptor = (key) => JSON.parse(new TextDecoder().decode(files.get(key)))
  if (!files.has('manifest.json')) throw Error('Expected a release manifest')
  const cart = {
    ...(files.has('cartridge.json') ? descriptor('cartridge.json') : {}),
    ...descriptor('manifest.json'),
  }
  const gameId = cart.gameId,
    route = gamePath(gameId),
    version = options.version || cart.version
  const metadata = Object.fromEntries(fields.filter((k) => cart[k] !== undefined).map((k) => [k, cart[k]]))
  const assets = await artwork(options, cart, files)
  const game = {
    ...metadata,
    shellPreset: options.shell || cart.shellPreset || cart.shell,
    ...options.metadata,
    id: gameId,
  }
  if (assets.some((a) => a.kind === 'screenshot')) game.screenshots = []
  if (options.dryRun) return { dryRun: true, game, version, assets: assets.map((x) => x.name), trc }
  await api('/studio/games', 'POST', game, options.host)
  await syncAssets(route, assets, options.host)
  const form = new FormData()
  form.append('version', version)
  form.append('changelog', options.changelog || '')
  form.append('file', new Blob([bytes]), gameId + '.mcart')
  return api(route + '/releases', 'POST', form, options.host)
}
