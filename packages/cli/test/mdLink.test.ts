import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'

const { startCartridgeServer } = await import(new URL('../run.mjs', import.meta.url).href)
const game = `export function createGame() {
  let host
  return {
    mount(c,h,api) {
      host = api
      const net = host.net
      net.on('welcome', () => { if (!net.isHost) net.sendEvent('hello', {x: 42}) })
      net.on('event', (id,name,data) => { if(name==='hello') net.setRoomState('answer', data.x, {hostOnly:true}) })
      net.on('roomState', (k,v) => { if(k==='answer') net.sendState({answer:v}) })
      net.on('state', (id,state) => { h.textContent='PLAY '+state.answer })
      net.on('hostChange', (id,local) => { if (local) h.textContent='MIGRATED' })
    }, update(){}, render(){}, setPaused(){}, setMuted(){}, setCRTFilter(){}, resize(){}, dispose(){}
  }
}`

test('two real devkit tabs: explicit invite, isolated gameplay, pause, host migration and teardown', { timeout: 40000 }, async t => {
  const target = await mkdtemp(join(tmpdir(), 'md-link-'))
  t.after(() => rm(target, { recursive: true, force: true }))
  await writeFile(join(target, 'cartridge.json'), JSON.stringify({ format: 2, gameId: 'demo', title: 'Demo',
    entry: 'game.js', artwork: 'cover.svg', multiplayer: { maxPlayers: 2, mode: 'coop' } }))
  await writeFile(join(target, 'game.js'), game)
  await writeFile(join(target, 'cover.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  const server = await startCartridgeServer({ target, open: false, watch: true })
  t.after(() => server.close())
  const { url } = server
  const csp = (await fetch(url + '/guest')).headers.get('content-security-policy')!
  assert.match(csp, /connect-src 'none'/); assert.doesNotMatch(csp, /ws:|wss:|unsafe-eval/)
  assert.ok((await fetch(url)).headers.get('content-security-policy')!.includes(url.replace('http:', 'ws:')))
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const ctx = await browser.newContext()
  await ctx.route('**/*', r => new URL(r.request().url()).origin === url ? r.continue() : r.abort())
  const sockets: string[] = [], errors: string[] = []
  let closed = 0
  const tab = async (path: string) => {
    const page = await ctx.newPage()
    page.on('pageerror', e => errors.push(e.message))
    page.on('websocket', s => { sockets.push(s.url()); s.on('close', () => { closed++ }) })
    page.setDefaultTimeout(11000)
    await page.goto(url + path)
    return page
  }
  const a = await tab('/')
  await a.locator('#createRoom').waitFor()
  assert.deepEqual([...sockets], [])
  await a.click('#createRoom')
  await a.locator('#linkStatus[data-live=true]').waitFor()
  const code = await a.inputValue('#room')
  assert.match(code, /^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/)
  const b = await tab('/?room=' + code.toLowerCase())
  await b.getByText('JOIN ROOM ' + code).waitFor()
  assert.equal(sockets.length, 1)
  await b.click('#joinRoom')
  for (const p of [a,b]) {
    await p.locator('#linkStatus').filter({ hasText: '2/2' }).waitFor()
    assert.equal(await p.getAttribute('iframe', 'sandbox'), 'allow-scripts')
    const frame = p.frames()[1]
    assert.deepEqual(await frame.evaluate(() => [origin, typeof RTCPeerConnection]), ['null','undefined'])
    await frame.waitForFunction(() => document.querySelector('#hud')?.textContent === 'PLAY 42')
  }
  assert.equal(sockets.length, 2)
  assert.ok(sockets.every(s => s === url.replace('http:', 'ws:') + '/rooms/md-demo/' + code))
  const reloaded = await fetch(url + '/reload', { method: 'POST', headers: { 'x-mdeck': 'reload' } })
  assert.equal((await reloaded.json()).revision, 1, 'identical bytes must not close the other tab')
  await a.click('#pause'); await a.locator('#paused').waitFor()
  assert.equal(await a.getAttribute('#linkStatus', 'data-live'), 'true')
  await a.click('#eject')
  await b.frames()[1].waitForFunction(() => document.querySelector('#hud')?.textContent === 'MIGRATED')
  await b.click('#leaveRoom')
  await b.locator('#createRoom').waitFor()
  // A watch revision revokes the old capability before the next BIOS sequence.
  await b.click('#createRoom')
  await b.locator('#linkStatus[data-live=true]').waitFor()
  const old = b.frames()[1]
  const detached = b.waitForEvent('framedetached', frame => frame === old)
  await writeFile(join(target, 'cartridge.json'), JSON.stringify({ format: 2, gameId: 'demo', title: 'Solo',
    entry: 'game.js', artwork: 'cover.svg' }))
  await detached
  await b.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#pause')!.disabled)
  assert.equal(await b.isVisible('#link'), false)
  assert.equal(sockets.length, 3); assert.equal(closed, 3)
  assert.deepEqual(errors, [])
})

test('remote override is trusted configuration only and never inherits the store slug or guest CSP', async t => {
  const target = await mkdtemp(join(tmpdir(), 'md-link-remote-'))
  t.after(() => rm(target, { recursive: true, force: true }))
  await writeFile(join(target, 'cartridge.json'), JSON.stringify({ format: 2, gameId: 'demo', title: 'Demo',
    entry: 'game.js', artwork: 'cover.svg', multiplayer: { maxPlayers: 2, mode: 'coop' } }))
  await writeFile(join(target, 'game.js'), game)
  await writeFile(join(target, 'cover.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  const net = 'wss://relay.invalid'
  const server = await startCartridgeServer({ target, open: false, net })
  t.after(() => server.close())
  const { url } = server
  const info = await (await fetch(url + '/info')).json()
  const csp = (await fetch(url + '/guest')).headers.get('content-security-policy')!
  assert.match(csp, /connect-src 'none'/); assert.ok(!csp.includes(net))
  assert.ok((await fetch(url)).headers.get('content-security-policy')!.includes(net))
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const sockets: string[] = []
  // All connections are intercepted. The browser never contacts the remote origin.
  await page.routeWebSocket(/.*/, ws => { sockets.push(ws.url()); void ws.close() })
  await page.goto(url + '/?net=wss://other.invalid&room=abc23')
  await page.getByText('JOIN ROOM ABC23').waitFor()
  assert.equal(sockets.length, 0)
  await page.click('#joinRoom')
  await page.locator('#linkStatus').filter({ hasText: 'RECONNECTING' }).waitFor()
  await page.click('#leaveRoom')
  assert.deepEqual(sockets, [`${net}/rooms/md-local-${info.cartridge.sha256.slice(0, 16)}/ABC23?maxPlayers=2`])
})
