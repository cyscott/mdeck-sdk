// Local MD-01 devkit. The starter ships this same module with vendored @mdeck/validator imports.
import { chromeFactory, guestFactory } from './linkBrowser.mjs'
import { installRelay, relayOrigin } from './roomsRelay.mjs'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { lstatSync, watch as watchFiles } from 'node:fs'
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  formatValidationReport,
  MD01_LIMITS,
  MD01_SDK_VERSION,
  readZip,
  rejectedInput,
  sha256,
  validateCartridgeFiles,
  ZipError,
} from '#validator'
import { packMcart, ValidationError } from '#validator/node'

const shells = [
  ['#ff6418', 'sunset-orange', 'orange'],
  ['#7d49c9', 'atomic-violet', 'violet'],
  ['#68dc34', 'toxic-lime', 'lime', 'green'],
  ['#c42b42', 'crimson-static', 'red', 'crimson'],
  ['#2c6be8', 'cobalt-pulse', 'blue', 'cobalt'],
  ['#19bde0', 'crystal-cyan', 'crystal', 'cyan'],
  ['#f5b228', 'amber-gold', 'gold', 'amber'],
  ['#e45ea8', 'sakura-pink', 'pink', 'sakura'],
  ['#2d333d', 'obsidian-clear', 'black', 'graphite', 'obsidian'],
]
function describe(m, digest) {
  const id = m.gameId ?? m.id,
    shell = m.shell ?? m.shellHex ?? 'titanium-smoke'
  const preset = shells.find((row) => row.includes(String(shell).toLowerCase()))
  const hex = [m.shellHex, shell].find((s) => typeof s === 'string' && /^#[\da-f]{6}$/i.test(s))
  return {
    id,
    gameId: id,
    multiplayer: m.multiplayer,
    title: m.title,
    version: m.version ?? '1.0.0',
    releaseId: m.releaseId,
    shell,
    shellHex: hex ?? preset?.[0] ?? '#7e8999',
    sha256: digest,
    saveSchema: m.saveSchema ?? 1,
    source: 'local-mcart',
    compatible: true,
    sdkRequired: m.sdk?.min ?? MD01_SDK_VERSION,
    catalogNo: m.catalogNo ?? 'MD-ROM',
    creator: m.creator ?? 'Independent',
    subtitle: m.subtitle ?? '',
    genre: m.genre ?? 'Arcade',
    category: m.category ?? m.genre ?? 'Arcade',
    players: m.players ?? '1 Player',
    releaseYear: m.releaseYear ?? String(new Date().getFullYear()),
    description: m.description ?? '',
    controlsSummary: m.controlsSummary ?? m.controls ?? [],
    coverArtUrl: m.artwork ?? m.coverArtUrl ?? m.cover,
    shellAttenuationHex: m.shellAttenuationHex ?? '#465264',
    shellTransmission: m.shellTransmission ?? 0.78,
    shellRoughness: m.shellRoughness ?? 0.24,
    pcbHex: m.pcbHex ?? '#1d4a41',
    accentHex: m.accentHex ?? '#46c6ff',
  }
}

// Pack stages in isolation. Never import a project's module or execute a build config on the host.
async function archive(target) {
  const stat = await lstat(target)
  if (stat.isDirectory()) {
    const dir = await mkdtemp(join(tmpdir(), 'md01-run-'))
    try {
      const { outPath } = await packMcart(target, join(dir, 'stage.mcart'))
      return await readFile(outPath)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  if (!stat.isFile() || !/\.mcart$/i.test(target))
    throw new ZipError('Expected a stage directory or .mcart file', 'E-13')
  if (stat.size > MD01_LIMITS.maxCompressedBytes) throw new ZipError(`Archive is ${stat.size} bytes`, 'E-01')
  return readFile(target)
}
async function snapshot(target) {
  try {
    const bytes = await archive(target),
      entries = await readZip(bytes)
    const validation = await validateCartridgeFiles(entries, { compressedBytes: bytes.length })
    if (!validation.passed) throw new ValidationError(validation)
    const files = new Map(entries.map((f) => [f.path, f.data]))
    const text = (path) => new TextDecoder().decode(files.get(path))
    const descriptor = (path) => (files.has(path) ? JSON.parse(text(path)) : {})
    const m = { ...descriptor('cartridge.json'), ...descriptor('manifest.json') }
    let entry = m.entry ?? 'index.html'
    // Only resolve the diagnostic wrapper's packaged script. Never render cartridge HTML.
    if (/\.html?$/i.test(entry)) {
      const match = /<script\b[^>]*?\ssrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(text(entry))
      if (match)
        entry =
          entry.slice(0, entry.lastIndexOf('/') + 1) + (match[1] ?? match[2] ?? match[3]).replace(/^\.\//, '')
    }
    if (!files.has(entry) || !/\.(?:[cm]?js|ts)$/i.test(entry))
      throw new ZipError(`Missing packaged JavaScript entry: ${entry}. Bundle the game factory.`, 'E-11')
    if (/\.ts$/i.test(entry)) {
      try {
        files.set(entry, Buffer.from(stripTypeScriptTypes(text(entry))))
      } catch (e) {
        throw new ZipError(`${e.message}. Bundle ${entry} to JavaScript first.`, 'E-11')
      }
    }
    return { validation, cartridge: describe(m, await sha256(bytes)), entry, files }
  } catch (err) {
    const validation = err.report ?? rejectedInput(err instanceof ZipError ? err.code : 'E-09', err.message)
    return { validation, cartridge: null, files: new Map() }
  }
}

function openBrowser(url) {
  const [app, ...args] =
    process.platform === 'win32'
      ? ['cmd', '/c', 'start', '', url]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', url]
  try {
    const child = spawn(app, args, { stdio: 'ignore', detached: true })
    child.on('error', () => {})
    child.unref()
  } catch {
    /* The URL is always returned, even without a desktop. */
  }
}

const types = {
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  ts: 'text/javascript',
  json: 'application/json',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  wasm: 'application/wasm',
}
function mime(path) {
  const ext = path.split('.').pop().toLowerCase()
  return Object.hasOwn(types, ext) ? types[ext] : 'application/octet-stream'
}
const commonCSP =
  "default-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
const guestScript = `(${guest})((${guestFactory})());`.replaceAll('\r\n', '\n')
const hash = createHash('sha256').update(guestScript).digest('base64')
const guestCSP = `${commonCSP}; sandbox allow-scripts; frame-ancestors 'self'; frame-src 'none'; connect-src 'none'; script-src 'sha256-${hash}' blob:; style-src 'unsafe-inline'; img-src blob: data:; media-src blob: data:; font-src blob: data:`
const guestHtml = `<!doctype html><meta charset="utf-8"><meta http-equiv="x-dns-prefetch-control" content="off">
<style>html,body,canvas,#hud{margin:0;width:100%;height:100%;overflow:hidden;touch-action:none}
body{background:#080b10;color:white;font:14px system-ui}canvas,#hud{position:absolute;inset:0}#hud{pointer-events:none}</style>
<canvas width="640" height="480"></canvas><div id="hud"></div><script>${guestScript}</script>`

export async function startCartridgeServer({
  target,
  port = 0,
  host = '127.0.0.1',
  open = true,
  watch = false,
  allowFault = false,
  net,
}) {
  const remote = relayOrigin(net)
  if (host !== '127.0.0.1') throw Error('Devkit only listens on 127.0.0.1')
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Expected port 0–65535')
  target = resolve(target)
  let cart = await snapshot(target)
  if (!cart.validation.passed && !allowFault) throw new ValidationError(cart.validation)
  const bootScript = `(${player})((${chromeFactory})(),${JSON.stringify({ remote, watch, audio: [], limits: MD01_LIMITS, sdk: MD01_SDK_VERSION })});`
  let revision = 1,
    refreshing,
    timer,
    closing,
    url
  const clients = new Set(),
    watchers = []
  function refresh() {
    // Serialize rebuilds; an older read must never replace a newer release.
    refreshing = Promise.resolve(refreshing).then(async () => {
      const next = await snapshot(target)
      // macOS may signal an atomic replacement more than once. A second
      // notification for the same bytes must not revoke an in-flight boot
      // (or kick the other players when one tab manually reboots).
      if (next.cartridge && next.cartridge.sha256 === cart.cartridge?.sha256) return
      cart = next
      revision++
      resetRooms()
      if (!cart.validation.passed) console.error(formatValidationReport(cart.validation))
    })
    return refreshing
  }
  function changed() {
    if (closing) return
    clearTimeout(timer)
    timer = setTimeout(async () => {
      const previous = revision
      await refresh()
      if (previous === revision) return
      for (const client of clients) client.write(`id: ${revision}\ndata: reload\n\n`)
    }, 180)
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Content-Security-Policy', `${commonCSP}; sandbox; frame-ancestors 'none'`)
    const send = (type, body) => res.writeHead(200, { 'Content-Type': type }).end(body)
    try {
      if (
        `http://${req.headers.host}` !== url ||
        ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])
      )
        return res.writeHead(403).end()
      const [path, query] = req.url.split('?')
      if (req.method === 'POST' && path === '/reload' && req.headers['x-mdeck'] === 'reload') await refresh()
      else if (req.method !== 'GET') return res.writeHead(405).end()
      if (path === '/') {
        res.setHeader(
          'Content-Security-Policy',
          `${commonCSP}; frame-ancestors 'none'; frame-src ${url}/guest; connect-src 'self' ${remote ?? url.replace('http:', 'ws:')}; script-src ${url}/boot.js; style-src 'unsafe-inline'; img-src data:`,
        )
        return send('text/html; charset=utf-8', chromeHtml)
      }
      if (path === '/guest') {
        res.setHeader('Content-Security-Policy', guestCSP)
        return send('text/html; charset=utf-8', guestHtml)
      }
      if (path === '/boot.js') return send(types.js, bootScript)
      if (path === '/info' || path === '/reload') {
        const { entry, cartridge, validation, files } = cart
        return send(
          types.json,
          JSON.stringify({ revision, entry, cartridge, validation, paths: [...files.keys()] }),
        )
      }
      if (path === '/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' })
        clients.add(res)
        res.on('close', () => clients.delete(res))
        const last = req.headers['last-event-id'] ?? new URLSearchParams(query).get('revision')
        res.write(`id: ${revision}\n${last && +last !== revision ? 'data: reload' : ': connected'}\n\n`)
        return
      }
      if (path.startsWith('/cart/')) {
        const file = decodeURIComponent(path.slice(6)),
          expected = new URLSearchParams(query).get('revision')
        if (expected && +expected !== revision) return res.writeHead(409).end()
        if (cart.files.has(file)) {
          // A direct navigation must never execute archive content in the host origin.
          res.setHeader('Content-Disposition', 'attachment')
          return send(mime(file), cart.files.get(file))
        }
      }
      res.writeHead(404).end()
    } catch {
      res.writeHead(400).end()
    }
  })
  const resetRooms = installRelay(server, () => ({ origin: url, cart: closing || remote ? null : cart.cartridge }))
  function close() {
    closing ??= new Promise((resolveClose) => {
      clearTimeout(timer)
      resetRooms()
      for (const watcher of watchers) watcher.close()
      for (const client of clients) client.end()
      server.close(resolveClose)
      server.closeAllConnections()
    }).then(() => refreshing)
    return closing
  }
  server.listen(port, host)
  await once(server, 'listening')
  port = server.address().port
  url = `http://${host}:${port}`
  if (watch) {
    // Watch the parent too: packMcart and many editors replace files by rename.
    let tree
    function attachTree() {
      tree?.close()
      tree = undefined
      if (!lstatSync(target, { throwIfNoEntry: false })?.isDirectory()) return
      tree = watchFiles(target, { recursive: true }, (_, name) => {
        if (!name || !/(^|[/\\])(?:\.git|node_modules)(?:[/\\]|$)|\.mcart$/i.test(name)) changed()
      })
      tree.on('error', changed)
    }
    try {
      attachTree()
      watchers.push({ close: () => tree?.close() })
      const parent = watchFiles(dirname(target), (_, name) => {
        if (name && name !== basename(target)) return
        try {
          attachTree()
        } catch {
          /* A replacement may still be in progress. */
        }
        changed()
      })
      watchers.push(parent)
      parent.on('error', changed)
    } catch (e) {
      await close()
      throw e
    }
  }
  if (open) openBrowser(url)
  return {
    url,
    port,
    host,
    cartridge: cart.cartridge,
    validation: cart.validation,
    bootSequenceForced: true,
    close,
  }
}

export const runOptions = {
  net: { type: 'string' },
  port: { type: 'string' },
  'no-open': { type: 'boolean' },
  watch: { type: 'boolean' },
  'allow-fault': { type: 'boolean' },
}
export async function runCommand(args, defaultTarget = '.') {
  const { values, positionals } = parseArgs({ args, options: runOptions, allowPositionals: true })
  if (positionals.length > 1 || !/^\d+$/.test(values.port ?? '0'))
    throw Error('Expected [dir|archive] [--port N]')
  const server = await startCartridgeServer({
    target: positionals[0] ?? defaultTarget,
    port: Number(values.port ?? 0),
    open: !values['no-open'],
    watch: values.watch,
    net: values.net,
    allowFault: values['allow-fault'],
  })
  if (!server.validation.passed) console.error(formatValidationReport(server.validation))
  console.log(
    `MDeck 01 Devkit running at ${server.url}. Forced 3.4s MD-01 boot sequence active.${values.watch ? ' Watching for changes.' : ''}`,
  )
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, server.close)
}

// Shared by the SDK and offline stdio servers. No sockets survive a disconnected client.
export function cartridgeRunners() {
  const active = new Map()
  let disconnected = false
  async function stop(url) {
    const stopped = [...active.keys()].filter((key) => !url || key === url)
    await Promise.all(
      stopped.map((key) => {
        const runner = active.get(key)
        active.delete(key)
        return runner.close()
      }),
    )
    return { stopped }
  }
  function disconnect() {
    disconnected = true
    return stop()
  }
  process.stdin.once('end', disconnect)
  process.stdin.once('close', disconnect)
  for (const sig of ['SIGINT', 'SIGTERM'])
    process.once(sig, async () => {
      await disconnect()
      process.exit(0)
    })
  async function run({ path, port, open = true, watch = true }) {
    const runner = await startCartridgeServer({ target: path, port, open, watch })
    const { url, bootSequenceForced, cartridge, validation } = runner
    if (disconnected || process.stdin.readableEnded) await runner.close()
    else active.set(url, runner)
    const { id, title, version, shell, sha256 } = cartridge
    const { status, passed, metrics } = validation
    return {
      url,
      bootSequenceForced,
      cartridge: { id, title, version, shell, sha256 },
      multiplayer: cartridge.multiplayer
        ? { available: true, mode: cartridge.multiplayer.mode, maxPlayers: cartridge.multiplayer.maxPlayers, transport: 'loopback' }
        : { available: false },
      validation: { status, passed, metrics },
      watching: watch,
      message: `MDeck 01 Devkit running at ${url}. Forced 3.4s MD-01 boot sequence active.`,
    }
  }
  return { run, stop }
}

// Mirrors engine3d/cartridgeShellHtml. Only the parent transfers an init port.
function guest(link) {
  'use strict'
  addEventListener('message', function init(event) {
    if (event.source !== parent || event.data?.type !== 'init' || !event.ports[0]) return
    removeEventListener('message', init)
    const { session, files, entry, cartridge } = event.data
    const port = event.ports[0]
    const network = link.guestNet(event.data.net?.maxPlayers, session, port)
    const send = (type, value) => port.postMessage({ session, type, value })
    const fault = (error) => send('fault', String(error?.message || error).slice(0, 1024))
    let game,
      audio = null,
      disposed = false,
      paused = false
    let { muted, crt, save } = event.data
    // WebRTC is not consistently covered by CSP connect-src.
    for (const key of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection']) {
      if (key in window) Object.defineProperty(window, key, { value: undefined, configurable: false })
    }
    // connect-src 'none' also blocks native fetch(blob:). Resolve Request objects
    // (including Three FileLoader) from the transferred Blobs without network I/O.
    const blobs = new Map(),
      urls = new Map()
    const createURL = URL.createObjectURL.bind(URL),
      revokeURL = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = (blob) => {
      const url = createURL(blob)
      blobs.set(url, blob)
      return url
    }
    URL.revokeObjectURL = (url) => {
      blobs.delete(url)
      revokeURL(url)
    }
    for (const [path, blob] of files) urls.set(path, URL.createObjectURL(blob))
    files.clear()
    function asset(value) {
      const raw = String(value)
      if (blobs.has(raw)) return raw
      if (/^data:/i.test(raw)) {
        const comma = raw.indexOf(','),
          header = raw.slice(5, comma),
          data = raw.slice(comma + 1)
        const body = /;base64$/i.test(header)
          ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
          : decodeURIComponent(data)
        return URL.createObjectURL(new Blob([body], { type: header.split(';')[0] }))
      }
      const base = 'https://cartridge.invalid/',
        parsed = new URL(raw, base)
      if (parsed.origin !== 'https://cartridge.invalid' || /^[a-z][\w+.-]*:/i.test(raw.trim()))
        throw new TypeError('E-07: Network access denied')
      const path = decodeURIComponent(parsed.pathname.slice(1))
      const url =
        urls.get(path) ||
        urls.get(entry.slice(0, entry.lastIndexOf('/') + 1) + path) ||
        urls.get(path.replace(/^cart\//, ''))
      if (!url) throw new TypeError('Missing cartridge asset: ' + path)
      return url
    }
    const NativeRequest = Request
    window.Request = class extends NativeRequest {
      constructor(input, init) {
        super(input instanceof NativeRequest ? input : asset(input), init)
      }
    }
    window.fetch = async (input, init) => {
      const request = new Request(input, init)
      request.signal.throwIfAborted()
      const blob = blobs.get(request.url)
      if (!blob || !['GET', 'HEAD'].includes(request.method))
        throw new TypeError('E-07: Network access denied')
      return new Response(request.method === 'HEAD' ? null : blob, {
        headers: { 'Content-Type': blob.type, 'Content-Length': String(blob.size) },
      })
    }
    for (const proto of [
      HTMLImageElement.prototype,
      HTMLMediaElement.prototype,
      HTMLSourceElement.prototype,
    ]) {
      const desc = Object.getOwnPropertyDescriptor(proto, 'src')
      if (desc?.set)
        Object.defineProperty(proto, 'src', {
          ...desc,
          set(v) {
            desc.set.call(this, v ? asset(v) : '')
          },
        })
      const set = proto.setAttribute
      proto.setAttribute = function (name, value) {
        if (String(name).toLowerCase() === 'src') this.src = value
        else set.call(this, name, value)
      }
    }
    const NativeAudio = Audio
    window.Audio = class extends NativeAudio {
      constructor(src) {
        super(...(src ? [asset(src)] : []))
      }
    }
    try {
      audio = new AudioContext()
    } catch {}
    function syncAudio() {
      if (audio && !disposed) (muted || paused ? audio.suspend() : audio.resume()).catch(() => {})
    }
    addEventListener('pointerdown', syncAudio, true)
    addEventListener(
      'click',
      (e) => {
        if (e.target.closest?.('a')) e.preventDefault()
      },
      true,
    )
    for (const type of ['keydown', 'keyup'])
      addEventListener(
        type,
        (e) => {
          if (!e.isTrusted || e.repeat) return
          if (type === 'keydown') {
            syncAudio()
            if (e.metaKey || e.altKey || e.ctrlKey) return
          }
          send(type, e.code)
        },
        true,
      )
    addEventListener('blur', () => send('releaseKeys'))
    function dispose() {
      if (disposed) return
      disposed = true
      network.dispose()
      try {
        game?.dispose?.()
      } finally {
        audio?.close().catch(() => {})
        for (const url of blobs.keys()) URL.revokeObjectURL(url)
        port.close()
      }
    }
    addEventListener('pagehide', dispose, { once: true })
    port.onmessage = ({ data }) => {
      if (disposed || data?.session !== session) return
      const { type, value } = data
      try {
        switch (type) {
          case 'frame':
            if (!paused) {
              game?.update?.(value.dt, value.input)
              game?.render?.()
            }
            send('rendered')
            break
          case 'resize':
            game?.resize?.(value.width, value.height)
            break
          case 'setPaused':
            paused = value
            game?.setPaused?.(paused)
            syncAudio()
            break
          case 'setCRTFilter':
            crt = value
            game?.setCRTFilter?.(crt)
            break
          case 'setMuted':
            muted = value
            game?.setMuted?.(muted)
            syncAudio()
            break
          case 'unlock':
            syncAudio()
            break
          case 'dispose':
            dispose()
            break
        }
      } catch (error) {
        fault(error)
      }
    }
    async function start() {
      syncAudio()
      const mod = await import(urls.get(entry))
      if (disposed) return
      const create = mod.createGame ?? mod.default
      // The SDK diagnostic is a side-effect module that paints the canvas once.
      if (create !== undefined) {
        game = await create()
        await game.mount(document.querySelector('canvas'), document.getElementById('hud'), {
          cartridge, net: network.port,
          audioContext: audio,
          isMuted: () => muted,
          isCRTEnabled: () => crt,
          setTelemetry: (text) => send('telemetry', String(text).slice(0, 1024)),
          requestPause: () => send('pause'),
          requestEject: () => send('eject'),
          save: {
            read: () => save,
            write(value) {
              if (
                typeof value === 'string' &&
                value.length <= 262144 &&
                new TextEncoder().encode(value).length <= 262144
              ) {
                save = value
                send('saveWrite', value)
              }
            },
          },
        })
      }
      send('ready')
    }
    addEventListener('error', (e) => fault(e.error || e.message))
    addEventListener('unhandledrejection', (e) => fault(e.reason))
    start().catch(fault)
  })
}

const chromeHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>MDeck 01 · Devkit</title>
<link rel="icon" href="data:,"><style>
*{box-sizing:border-box}
body{margin:0;background:radial-gradient(ellipse at top,#243d5a,#0b1423 85%);color:#132b54;min-height:100svh;display:grid;place-items:center;padding:2vmin;font:600 12px ui-monospace,monospace}
main{width:min(96vw,940px);border-radius:26px;background:linear-gradient(155deg,#faf7ee,#e6e2d6 60%,#cbc8bf);box-shadow:inset 0 3px white,0 6px #999486,0 18px 55px #0008;padding:clamp(12px,2vw,24px)}
header,nav,section,footer,#pad{display:flex;align-items:center;gap:10px}
header{margin:0 5px 15px;letter-spacing:.08em}
strong{font:1000 italic 23px Arial,sans-serif;letter-spacing:-1px}
b{color:#ec5019}
i{height:12px;flex:1;background:repeating-linear-gradient(115deg,#152c45 0 3px,transparent 3px 6px)}
#status{color:#f8f9f9;background:#132b54;border-radius:6px;padding:6px 10px}
#status:before{content:'● ';color:#ff7339;text-shadow:0 0 6px #ff7339}
section{align-items:stretch;gap:18px}
article{min-width:0;flex:1}
#bezel{background:#142234;padding:clamp(7px,1.2vw,14px);border-radius:22px;box-shadow:0 2px 1px #fff,inset 0 3px 6px #0009}
#glass{position:relative;aspect-ratio:4/3;overflow:hidden;background:#050912;border-radius:13px;isolation:isolate}
canvas,iframe,#glass:after{position:absolute;inset:0;width:100%;height:100%;border:none}
canvas{z-index:1}
#glass:after{content:'';pointer-events:none;z-index:3;box-shadow:inset 0 0 36px #030713ad;border-radius:inherit;background:repeating-linear-gradient(#01091420 0 1px,transparent 1px 3px),linear-gradient(130deg,#99dcff0d,transparent 60%)}
#glass.hd:has(canvas[hidden]):after{display:none}
#paused{position:absolute;inset:0;margin:auto;width:max-content;height:max-content;background:#071425df;color:white;padding:12px 20px;border:1px solid #8bcfff;border-radius:8px}
#sound{position:absolute;z-index:4;right:3%;top:4%;padding:6px;border-radius:4px;color:#b8eeff;background:#050912bf;font-size:10px;pointer-events:none}
nav{margin-top:12px;flex-wrap:wrap;gap:8px}
button{flex:auto;border:1px solid #a3a298;border-radius:8px;background:linear-gradient(#fffef9,#e3dfd3);box-shadow:inset 0 2px #fff7,0 3px 0 #9e9c91;color:inherit;font:bold 12px system-ui;padding:9px 8px;cursor:pointer;touch-action:manipulation}
button:hover{filter:brightness(1.06)}
button:active,button.active{transform:translateY(2px);box-shadow:none;filter:brightness(.87)}
button:disabled{opacity:.55;cursor:default}
#reboot,#pad [data-key=Space]{background:#ff661e;color:#231b13;border-color:#ba441b;box-shadow:0 3px #ad380e}
aside{width:200px;display:flex;flex-direction:column;gap:12px;justify-content:space-between}
#label{border-top:4px solid #ff5a1f;padding-top:8px;font:bold 17px system-ui;overflow-wrap:anywhere}
#swatch{float:left;margin:4px 8px 2px 0;border-radius:50%;width:17px;height:17px;box-shadow:inset 2px 2px 4px #fff8,inset -3px -3px 5px #0005,0 0 0 1px #0003}
#metrics{display:grid;gap:12px;background:#12243a;color:#c7edff;padding:14px;border-radius:10px;box-shadow:inset 0 2px 5px #050912;line-height:1.6;font-size:11px}
#metrics small{display:block;color:#81aacc;letter-spacing:1px}
#fps{color:#70e7ff;font-size:18px}
meter{display:block;width:100%;height:8px}
#pad{justify-content:space-between;user-select:none}
#pad div{display:grid;grid-template-columns:repeat(3,31px);grid-template-rows:repeat(3,31px)}
#pad button{touch-action:none;margin:1px;padding:0;background:#1a304b;color:white;border:0;box-shadow:0 2px #091425}
#pad div+div button{border-radius:50%}
#pad button:first-child{grid-column:2}
#pad button:nth-child(2){grid-column:1}
#pad button:nth-child(3){grid-column:3}
#pad button:last-child{grid-column:2}
#pad button.active{background:#278cdc}
footer{justify-content:space-between;margin-top:16px;color:#42516a;font-size:11px}
#telemetry{white-space:pre-wrap;overflow-wrap:anywhere;max-height:7em;overflow:auto}
#link{border-top:2px solid #243b58;padding:8px 0;overflow-wrap:anywhere}
#link input{width:100%;padding:6px;margin:5px 0;font:16px monospace}
#link button{margin:4px 2px}#linkStatus{font:bold 13px monospace}#linkStatus[data-live=true]{color:#007349}
#linkError{color:#9f2210}#relay{display:block;font-size:11px}
dialog{width:min(90%,580px);border-radius:14px;border:4px solid #172e4e;color:#172e4e}
pre{white-space:pre-wrap;word-break:break-all;max-height:50vh;overflow:auto}
dialog::backdrop{background:#05091299}
@media(max-width:750px){section{display:block}
aside{width:auto;margin-top:14px}
#metrics{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;padding:10px}
#pad div{grid-template-columns:repeat(3,40px);grid-template-rows:repeat(3,40px)}
#pad{justify-content:space-around;order:-1}
header{font-size:10px}
strong{font-size:18px}
footer{display:block}
nav button{padding:8px 5px}
}
</style></head><body><main>
<header><strong>MDECK <b>01</b></strong> DEVKIT <i></i><span id="status">VERIFY</span></header>
<section><article><div id="bezel"><div id="glass"><canvas id="boot" width="1024" height="768"></canvas><span id="paused" hidden>Ⅱ PAUSED</span><span id="sound" hidden>Click/Key for Audio</span></div></div>
<nav>
<button id="reboot">Reboot</button>
<button id="pause" disabled>Pause</button>
<button id="crt">CRT / HD</button>
<button id="mute">Mute</button>
<button id="inspect">Inspect Saves</button>
<button id="reload">Reload .mcart</button>
<button id="eject" disabled>Eject</button></nav></article>
<aside><div id="label"><span id="swatch"></span><span id="title">Cartridge</span></div>
<div id="link" hidden><b>MD-LINK</b><small id="relay"></small><div id="linkStatus" role="status"></div>
<button id="createRoom">Create Room</button><input id="room" aria-label="Room code" placeholder="Room code" autocomplete="off">
<button id="joinRoom">Join Room</button><button id="copyInvite" hidden>Copy Invite</button><button id="leaveRoom" hidden>Leave</button>
<div id="linkError" role="status"></div></div>
<div id="metrics"><span id="fps">— FPS</span>
<span><small>COMPRESSED</small><span id="rom">—</span> / 32 MiB</span>
<span><small>RAM + VRAM</small><span id="ram">—</span> / 128 MiB</span>
<span><small>GLB TRIS</small><span id="tris">—</span></span>
<span><small>MCARD</small><span id="bytes">0</span> B / 256 KiB<meter id="meter" max="262144"></meter></span></div>
<div>MD-PAD 01 <b> // </b> <span id="padStatus">KEY + TOUCH</span></div>
<div id="pad"><div>
<button data-key="ArrowUp">▲</button>
<button data-key="ArrowLeft">◀</button>
<button data-key="ArrowRight">▶</button>
<button data-key="ArrowDown">▼</button></div><div>
<button data-key="KeyC">C</button>
<button data-key="KeyX">D</button>
<button data-key="ShiftLeft">B</button>
<button data-key="Space">A</button></div></div></aside></section>
<footer><span id="telemetry" role="status"></span><span>WASD · SPACE A · SHIFT B · C · X D · ESC/M PAUSE</span></footer></main>
<dialog><form method="dialog"><strong>MCard</strong><pre></pre><button>Close</button></form></dialog><script src="/boot.js"></script></body></html>`

// Static host script. No archive bytes or metadata are ever embedded in executable HTML/JS.
function player(link, options) {
  'use strict'
  const { watch, audio, limits, sdk } = options
  const $ = (id) => document.getElementById(id)
  const canvas = $('boot'),
    glass = $('glass'),
    c = canvas.getContext('2d')
  const BOOT_DURATION = 3.4
  const endpoint = options.remote ?? 'ws://' + location.host
  $('relay').textContent = options.remote ? `Remote: ${options.remote}` : 'Local · loopback'
  const requested = new URLSearchParams(location.search).getAll('room')
  let invite = requested.length === 1 ? link.roomCode(requested[0]) : null
  function showLink(run) {
    if (run !== current) return
    const s = run.broker.snapshot()
    $('link').hidden = !run.ready || !s.available
    $('linkStatus').textContent = `● ${s.status.toUpperCase()} ${s.roomCode ?? ''}` +
      (s.connected ? ` · ${1 + s.peers.length}/${s.limits.maxPlayers}${s.isHost ? ' HOST' : ''}` : '')
    $('linkStatus').dataset.live = String(s.connected)
    if (s.connected) $('linkError').textContent = ''
    $('createRoom').hidden = $('joinRoom').hidden = !!s.roomCode
    $('room').readOnly = !!s.roomCode
    if (s.roomCode) $('room').value = s.roomCode
    $('copyInvite').hidden = !s.connected
    $('leaveRoom').hidden = !s.roomCode
  }
  $('room').oninput = () => {
    const code = link.roomCode($('room').value)
    $('joinRoom').textContent = code ? `JOIN ROOM ${code}` : 'Join Room'
  }
  $('room').onkeydown = e => { if (e.key === 'Enter' && !e.repeat && !$('joinRoom').hidden) $('joinRoom').click() }
  $('joinRoom').onclick = () => {
    if (!current?.ready) return
    $('linkError').textContent = current.broker.joinRoom($('room').value) ? '' : 'Expected 4–8 letters or digits'
  }
  $('createRoom').onclick = () => {
    $('linkError').textContent = ''
    if (current?.ready) current.broker.createRoom()
  }
  $('leaveRoom').onclick = () => { current?.broker?.leaveRoom(); $('room').oninput() }
  $('copyInvite').onclick = async () => {
    const run = current, code = run?.broker?.snapshot().roomCode
    if (!code) return
    const url = location.origin + '/?room=' + code
    try { await navigator.clipboard.writeText(url); if (current === run) $('linkError').textContent = 'Copied' }
    catch { if (current === run) prompt('Copy invite', url) }
  }
  let current,
    events,
    muted = false,
    crt = true
  const status = (text) => {
    $('status').textContent = text
  }
  const telemetry = (text) => {
    $('telemetry').textContent = text
  }
  const kib = (n) => (n / 1024).toFixed(1) + ' KiB'
  const mib = (n) => (n / 1048576).toFixed(2) + ' MiB'
  const ramp = (t, a, b) => {
    const u = Math.min(1, Math.max(0, (t - a) / (b - a)))
    return u * u * (3 - 2 * u)
  }
  // engine3d/brand and the console CRT canvas, in its native 1024 × 768 space.
  const facets = [
    '22,0 22,50 50,31',
    '22,50 22,80 50,59 50,31',
    '50,31 78,0 78,50',
    '78,0 100,15 78,50',
    '0,15 22,0 22,50',
    '0,15 22,50 0,65',
    '0,65 22,50 22,80',
    '78,50 100,15 100,65',
    '78,50 100,65 78,80',
    '22,0 50,23 50,58 22,36',
    '50,23 78,44 78,80 50,58',
  ]
  const bootPalette = [
    '#38ceff',
    '#214d96',
    '#2aaeff',
    '#b8eeff',
    '#2a5db3',
    '#ff6c30',
    '#ffbe3d',
    '#ff7538',
    '#24529e',
    '#ffae2b',
    '#f25624',
  ]
  function draw(mode, t = 0, message = '') {
    const boot = mode === 'boot',
      fault = mode === 'fault'
    const bg = c.createRadialGradient(512, 350, 5, 512, 384, 650)
    bg.addColorStop(0, fault ? '#461f1c' : '#192733')
    bg.addColorStop(1, '#050912')
    c.fillStyle = bg
    c.fillRect(0, 0, 1024, 768)
    c.save()
    c.textAlign = 'center'
    c.fillStyle = '#e7fbff'
    if (fault) {
      c.fillStyle = '#ff7139'
      c.font = 'bold 44px monospace'
      c.fillText('!   CARTRIDGE FAULT', 512, 283)
      c.fillStyle = 'white'
      c.font = '32px monospace'
      c.fillText(message, 512, 389, 900)
      c.fillText('EJECT CARTRIDGE', 512, 516)
    } else if (boot && t < 0.19) {
      c.globalAlpha = 0.3 + 0.65 * Math.random()
      for (let y = 0; y < 768; y += 5) {
        c.fillStyle = `hsl(188,30%,${Math.random() * 90}%)`
        c.fillRect(0, y, 1024, 5)
      }
      c.fillStyle = 'white'
      c.fillRect(0, 370, 1024, 20)
    } else {
      c.translate(512, boot ? 319 : 330)
      c.save()
      const scale = boot ? 2.96 : 2.24
      c.scale(scale, scale)
      c.translate(-50, -40)
      facets.forEach((points, i) => {
        c.save()
        const u = boot ? 1 - ramp(t, 0.18 + i * 0.066, 1.1 + i * 0.068) : 0
        c.globalAlpha = 1 - u
        c.translate(u * Math.cos(i * 2) * 165, u * Math.sin(i * 2) * 118)
        c.rotate(u * 0.8)
        const g = c.createLinearGradient(0, 0, 100, 80)
        const shine = (Math.sin(t * (boot ? 2.6 : 0.8) - 2.1) + 1) * 0.5
        const base = bootPalette[i]
        g.addColorStop(0, base)
        g.addColorStop(1, base)
        g.addColorStop(Math.max(0, shine - 0.14), base)
        g.addColorStop(shine, i % 2 ? '#fff4cc' : '#e6f9ffcc')
        g.addColorStop(Math.min(1, shine + 0.14), base)
        c.fillStyle = g
        c.strokeStyle = '#ffffff66'
        c.lineWidth = 0.34
        const path = new Path2D('M' + points + 'Z')
        c.fill(path)
        c.stroke(path)
        c.restore()
      })
      c.restore()
      c.shadowColor = '#56c7ff'
      c.shadowBlur = 16
      if (boot) {
        const flash = Math.exp(-24 * (t - 1.75) ** 2)
        c.save()
        c.globalAlpha = flash
        c.scale(1, 0.08)
        const flare = c.createRadialGradient(0, 0, 0, 0, 0, 515)
        flare.addColorStop(0, '#fff')
        flare.addColorStop(0.26, '#6ad4ffcc')
        flare.addColorStop(0.54, '#ff7d3088')
        flare.addColorStop(1, '#ffd88e00')
        c.fillStyle = flare
        c.fillRect(-515, -515, 1030, 1030)
        c.restore()
        c.globalAlpha = ramp(t, 1.76, 2.32)
        c.font = '900 84px Arial, sans-serif'
        c.fillText('MDECK', 0, 233)
        c.font = '30px monospace'
        c.fillText('by Makebelieve', 0, 293)
        const {
          cartridge: cart,
          validation: { metrics: m },
        } = current.info
        c.shadowBlur = 4
        c.fillStyle = '#061123bc'
        c.fillRect(-476, 322, 952, 103)
        c.font = 'bold 21px monospace'
        c.fillStyle = '#8edeff'
        c.fillText(`MD-01 BIOS v${sdk} · VERIFYING CARTRIDGE... OK`, 0, 350)
        c.fillStyle = cart.shellHex + 'cc'
        c.beginPath()
        c.arc(-435, 375, 10, 0, 2 * Math.PI)
        c.fill()
        c.fillStyle = '#e7fbff'
        c.fillText(`${cart.title}  /  ${cart.id}  /  v${cart.version}`, 0, 382, 822)
        c.font = '18px monospace'
        c.fillStyle = '#a4bdd2'
        c.fillText(
          `ROM ${kib(m.compressedBytes)} / 32 MiB · RAM ${mib(m.residentEstimateBytes)} / 128 MiB · SHA-256 ${cart.sha256.slice(0, 12)}`,
          0,
          412,
          904,
        )
      } else {
        c.globalAlpha = 0.84 + 0.12 * Math.sin(t * 2.2)
        c.font = 'bold 40px monospace'
        c.fillText(message || 'INSERT CARTRIDGE', 0, 202)
      }
    }
    c.restore()
  }

  let context, sample
  async function recording() {
    for (const path of audio) {
      try {
        return await context.decodeAudioData(await (await fetch(path)).arrayBuffer())
      } catch {}
    }
  }
  function audioContext() {
    if (!context) {
      try {
        context = new AudioContext()
        sample = recording()
        context.onstatechange = () => {
          soundIndicator()
          if (current?.start && !current.frame) chime(current)
        }
      } catch {}
    }
    return context
  }
  function soundIndicator() {
    $('sound').hidden = muted || context?.state === 'running'
  }
  async function chime(run) {
    const ctx = audioContext()
    soundIndicator()
    if (!ctx || muted || run.sounding || ctx.state !== 'running') return
    const buffer = await sample
    if (current !== run || !run.start || muted || run.sounding || run.frame) return
    const elapsed = (performance.now() - run.start) / 1000
    if (elapsed >= BOOT_DURATION) return
    run.sounding = true
    const now = ctx.currentTime
    if (buffer) {
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(ctx.destination)
      source.start(now, Math.min(buffer.duration, elapsed))
      run.voices.push(source)
    } else {
      // Four overlapping, gently detuned voices when the console recording isn't installed.
      ;[146.83, 220, 369.99, 554.37].forEach((hz, i) => {
        const osc = ctx.createOscillator(),
          gain = ctx.createGain()
        const at = now + i * 0.105,
          end = at + 2.85
        osc.type = i === 0 ? 'triangle' : 'sine'
        osc.frequency.value = hz
        osc.detune.value = i * 1.5 - 2
        gain.gain.setValueAtTime(0, at)
        gain.gain.linearRampToValueAtTime(0.085, at + 0.12)
        gain.gain.exponentialRampToValueAtTime(0.0001, end)
        osc.connect(gain).connect(ctx.destination)
        osc.start(at)
        osc.stop(end)
        run.voices.push(osc)
      })
    }
  }
  function silence(run) {
    for (const voice of run.voices.splice(0)) voice.stop()
  }
  function unlock() {
    send('unlock')
    const run = current
    audioContext()
      ?.resume()
      .then(() => {
        soundIndicator()
        if (run?.start && run === current) chime(run)
      })
      .catch(() => {})
  }
  for (const type of ['pointerdown', 'click', 'keydown']) addEventListener(type, unlock, true)

  const byteCount = (text) => new TextEncoder().encode(text ?? '').length
  function validSave(text) {
    return (
      typeof text === 'string' && text.length <= limits.maxSaveBytes && byteCount(text) <= limits.maxSaveBytes
    )
  }
  function showBytes(text) {
    $('bytes').textContent = $('meter').value = byteCount(text)
  }
  function save(run, text) {
    if (!validSave(text)) return
    run.save = text
    showBytes(text)
    try {
      localStorage.setItem(run.key, text)
    } catch {
      telemetry('MCard storage unavailable · temporary save only')
    }
  }
  $('inspect').onclick = () => {
    document.querySelector('pre').textContent =
      `${current?.key ?? 'No cartridge'}\n\n${current?.save ?? 'Empty'}`
    document.querySelector('dialog').showModal()
  }

  // Keep taps until an actual HAL frame is sent, even if the previous frame is still in flight.
  const keys = new Set(),
    touch = new Map(),
    taps = new Set()
  const bindings = [
    'Space',
    'Enter',
    'NumpadEnter',
    'ShiftLeft',
    'ShiftRight',
    'KeyC',
    'KeyX',
    'Escape',
    'KeyM',
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
  ]
  function key(code, down) {
    if (!bindings.includes(code)) return
    if (down && !keys.has(code)) {
      if (current?.ready && !current.paused) taps.add(code)
      if (code === 'Escape' || code === 'KeyM') pause()
      if (code === 'KeyC' && current?.ready) current.camera = true
    }
    if (down) keys.add(code)
    else keys.delete(code)
  }
  addEventListener('keydown', (e) => {
    if (e.target.closest?.('#link')) return
    if (
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      !bindings.includes(e.code) ||
      document.querySelector('dialog[open]')
    )
      return
    e.preventDefault()
    if (!e.repeat) key(e.code, true)
  })
  addEventListener('keyup', (e) => key(e.code, false))
  function release() {
    keys.clear()
    touch.clear()
    taps.clear()
  }
  addEventListener('blur', release)
  document.addEventListener('visibilitychange', () => {
    if (!current?.ready) return
    current.broker.suspend(document.hidden)
    if (document.hidden && !current.paused) { current.automatic = true; pause() }
    else if (!document.hidden && current.automatic) { current.automatic = false; if (current.paused) pause() }
  })
  const controls = document.querySelectorAll('[data-key]')
  for (const button of controls) {
    button.onpointerdown = (e) => {
      button.setPointerCapture(e.pointerId)
      touch.set(e.pointerId, button.dataset.key)
      if (current?.ready && !current.paused) taps.add(button.dataset.key)
      if (button.dataset.key === 'KeyC' && current?.ready) current.camera = true
    }
    button.onlostpointercapture = (e) => touch.delete(e.pointerId)
  }
  let lastMenu = false,
    lastCamera = false
  function input(run) {
    let pad
    try {
      pad = navigator.getGamepads?.().find((p) => p?.connected)
    } catch {}
    const rawAxes = Array.from(pad?.axes ?? []),
      rawButtons = Array.from(pad?.buttons ?? [], (b) => b.pressed)
    const rawButtonValues = Array.from(pad?.buttons ?? [], (b) => b.value ?? +b.pressed)
    const axis = (v = 0) => Math.sign(v) * Math.max(0, Math.min(1, (Math.abs(v) - 0.13) / 0.87))
    const virtual = [...touch.values()]
    const held = (n, ...codes) =>
      !!rawButtons[n] || codes.some((k) => keys.has(k) || taps.has(k) || virtual.includes(k))
    const steer = +held(15, 'KeyD', 'ArrowRight') - +held(14, 'KeyA', 'ArrowLeft') || axis(rawAxes[0])
    const vertical = +held(13, 'KeyS', 'ArrowDown') - +held(12, 'KeyW', 'ArrowUp') || axis(rawAxes[1])
    const a = held(0, 'Space', 'Enter', 'NumpadEnter'),
      b = held(1, 'ShiftLeft', 'ShiftRight')
    const c = held(3, 'KeyC'),
      d = held(2, 'KeyX'),
      m = held(9) || held(16)
    if (m && !lastMenu) pause()
    if (c && !lastCamera) run.camera = true
    lastMenu = m
    lastCamera = c
    const buttons = { a, b, c, d, m, left: steer < 0, right: steer > 0, up: vertical < 0, down: vertical > 0 }
    const visual = [buttons.up, buttons.left, buttons.right, buttons.down, c, d, b, a]
    controls.forEach((el, i) => el.classList.toggle('active', visual[i]))
    const name = pad ? 'GAMEPAD' : 'KEY + TOUCH'
    if ($('padStatus').textContent !== name) $('padStatus').textContent = name
    return {
      steer,
      vertical,
      throttle: Math.max(-vertical, rawButtonValues[7] ?? 0),
      brake: Math.max(vertical, rawButtonValues[6] ?? 0),
      boost: a,
      drift: b,
      cameraToggle: !!run.camera,
      pausePressed: false,
      gamepadConnected: !!pad,
      gamepadName: pad?.id ?? '',
      rawAxes,
      rawButtons,
      rawButtonValues,
      buttons,
    }
  }
  function send(type, value) {
    current?.port?.postMessage({ session: current.session, type, value })
  }
  function resize() {
    if (current?.ready) send('resize', { width: glass.clientWidth, height: glass.clientHeight })
  }
  new ResizeObserver(resize).observe(glass)
  function pause() {
    if (!current?.ready) return
    const paused = (current.paused = !current.paused)
    current.camera = false
    release()
    send('setPaused', paused)
    $('paused').hidden = !paused
    $('pause').textContent = paused ? 'Resume' : 'Pause'
    status(paused ? 'PAUSED' : 'LIVE')
    if (paused) $('pause').focus()
    else {
      current.last = performance.now()
      current.since = current.last
      current.frames = 0
    }
  }
  $('pause').onclick = pause
  $('mute').onclick = () => {
    muted = !muted
    if (muted && current) silence(current)
    send('setMuted', muted)
    $('mute').textContent = muted ? 'Unmute' : 'Mute'
    soundIndicator()
  }
  $('crt').onclick = () => {
    crt = !crt
    glass.classList.toggle('hd', !crt)
    $('crt').textContent = crt ? 'CRT / HD' : 'HD / CRT'
    send('setCRTFilter', crt)
    resize()
  }
  function dispose() {
    if (!current) return
    const run = current
    run.broker?.dispose()
    $('link').hidden = true
    $('linkError').textContent = $('room').value = ''
    $('room').oninput()
    run.controller.abort()
    clearTimeout(run.timeout)
    silence(run)
    send('dispose')
    run.port?.close()
    run.frame?.remove()
    current = null
    release()
    controls.forEach((el) => el.classList.remove('active'))
    canvas.hidden = false
    $('pause').disabled = true
    $('pause').textContent = 'Pause'
    $('paused').hidden = true
    $('eject').disabled = true
    $('fps').textContent = '— FPS'
  }
  function fault(message) {
    dispose()
    status('FAULT')
    telemetry(message)
    draw('fault', 0, message.split('\n')[0].slice(0, 80))
  }
  function eject() {
    dispose()
    status('EJECTED')
    $('title').textContent = 'No cartridge'
    $('swatch').style.backgroundColor = 'transparent'
    for (const id of ['rom', 'ram', 'tris']) $(id).textContent = '—'
    showBytes(null)
    telemetry('Cartridge ejected · Reboot to reinsert')
    draw('standby')
  }
  function mount(run) {
    const { entry, cartridge } = run.info
    const frame = (run.frame = document.createElement('iframe'))
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.allow = 'autoplay'
    frame.title = cartridge.title
    const { port1, port2 } = new MessageChannel()
    const session = (run.session = crypto.randomUUID())
    run.port = port1
    const broker = run.broker = link.createNetBroker(cartridge.multiplayer ? {
      // A remote development override must not impersonate a store release.
      gameId: options.remote ? 'md-local-' + cartridge.sha256.slice(0, 16) : 'md-' + cartridge.id,
      maxPlayers: cartridge.multiplayer.maxPlayers,
      createSocket: (id, code) => new WebSocket(`${endpoint}/rooms/${id}/${code}${options.remote ? `?maxPlayers=${cartridge.multiplayer.maxPlayers}` : ''}`),
    } : undefined)
    broker.attach(session, msg => port1.postMessage(msg))
    broker.port.on('status', () => showLink(run))
    broker.port.on('error', error => { $('linkError').textContent = error.message })
    run.timeout = setTimeout(() => fault('Cartridge boot timed out'), 20000)
    port1.onmessage = ({ data }) => {
      if (current !== run || data?.session !== session) return
      const { type, value } = data
      switch (type) {
        case 'net:tx': if (run.ready) broker.accept(data); break
        case 'ready':
          if (run.ready) break
          clearTimeout(run.timeout)
          run.ready = true
          if (run.invite && broker.port.available) { $('room').value = run.invite; $('room').oninput() }
          showLink(run)
          run.last = run.since = performance.now()
          run.frames = 0
          send('setCRTFilter', crt)
          send('setMuted', muted)
          resize()
          $('pause').disabled = false
          break
        case 'rendered':
          if (!run.pending) return
          run.pending = false
          run.frames++
          if (canvas.hidden === false) {
            canvas.hidden = true
            if (!run.paused) status('LIVE')
          }
          break
        case 'saveWrite':
          save(run, value)
          break
        case 'pause':
          if (run.ready && !run.paused) pause()
          break
        case 'eject':
          eject()
          break
        case 'telemetry':
          if (typeof value === 'string') telemetry(value.slice(0, 1024))
          break
        case 'fault':
          if (typeof value === 'string') fault(value.slice(0, 1024))
          break
        case 'releaseKeys':
          keys.clear()
          break
        case 'keydown':
        case 'keyup':
          if (document.activeElement === frame || type === 'keyup') key(value, type === 'keydown')
          break
      }
    }
    frame.onload = () => {
      if (current !== run) return
      frame.onload = () => {
        if (current === run) fault('Cartridge navigation is not allowed')
      }
      frame.contentWindow.postMessage(
        { type: 'init', session, entry, files: run.files, cartridge, muted, crt, save: run.save, net: cartridge.multiplayer },
        '*',
        [port2],
      )
      run.files.clear()
    }
    frame.src = '/guest'
    glass.prepend(frame)
  }
  async function boot(reload = false) {
    dispose()
    const run = (current = { controller: new AbortController(), voices: [], save: null, invite })
    invite = null
    const signal = run.controller.signal
    status('VERIFY')
    telemetry('Verifying cartridge…')
    draw('standby', 0, 'VERIFYING CARTRIDGE…')
    try {
      const response = await fetch(reload ? '/reload' : '/info', {
        signal,
        ...(reload && { method: 'POST', headers: { 'x-mdeck': 'reload' } }),
      })
      if (!response.ok) throw Error('Cannot read cartridge')
      const info = (run.info = await response.json())
      if (current !== run) return
      const { cartridge: cart, validation, paths, revision } = info
      if (watch && !events) {
        events = new EventSource('/events?revision=' + revision)
        events.onmessage = () => boot()
      }
      const m = validation.metrics
      $('rom').textContent = kib(m.compressedBytes)
      $('ram').textContent = mib(m.residentEstimateBytes)
      $('tris').textContent = m.glbTriangles.toLocaleString()
      $('title').textContent = cart ? `${cart.title} · v${cart.version}` : 'Cartridge fault'
      $('swatch').style.backgroundColor = cart?.shellHex ?? '#ff5a1f'
      showBytes(null)
      if (!validation.passed)
        return fault(
          validation.errors.map((e) => `${e.code} ${e.path ?? ''} ${e.message}\nFIX: ${e.fix}`).join('\n'),
        )
      run.key = `mdeck:devkit:${cart.id}:v${cart.saveSchema}`
      try {
        const saved = localStorage.getItem(run.key)
        if (validSave(saved)) run.save = saved
      } catch {}
      showBytes(run.save)
      telemetry(`${cart.id} · SHA-256 ${cart.sha256.slice(0, 12)}${watch ? ' · WATCH' : ''}`)
      $('eject').disabled = false
      status('BOOT')
      run.start = performance.now()
      chime(run)
      // Fetch only the verified revision. No cartridge script can execute during the BIOS animation.
      const files = await Promise.all(
        paths.map(async (path) => {
          const res = await fetch(
            '/cart/' + path.split('/').map(encodeURIComponent).join('/') + '?revision=' + revision,
            { signal },
          )
          if (!res.ok) throw Error('Cartridge changed during transfer. Reload .mcart.')
          return [path, await res.blob()]
        }),
      )
      run.files = new Map(files)
    } catch (error) {
      if (current === run) fault(error.message)
    }
  }
  function tick(now) {
    requestAnimationFrame(tick)
    const run = current
    if (!run?.start) return
    if (!run.frame) {
      const t = Math.max(0, (now - run.start) / 1000)
      draw('boot', Math.min(t, BOOT_DURATION))
      if (t >= BOOT_DURATION && run.files) {
        silence(run)
        mount(run)
      }
      return
    }
    if (!run.ready) return
    const state = input(run)
    if (now - run.since >= 1000) {
      $('fps').textContent = Math.round((1000 * run.frames) / (now - run.since)) + ' FPS'
      run.since = now
      run.frames = 0
    }
    if (run.paused) {
      run.last = now
      return
    }
    if (run.pending) return
    run.pending = true
    send('frame', {
      dt: Math.max(0, Math.min(limits.maxDeltaSeconds, (now - run.last) / 1000)),
      input: state,
    })
    run.last = now
    taps.clear()
    run.camera = false
  }
  $('eject').onclick = eject
  $('reboot').onclick = $('reload').onclick = () => boot(true)
  addEventListener('pagehide', () => {
    events?.close()
    events = undefined
    dispose()
  })
  addEventListener('pageshow', (e) => {
    if (e.persisted) boot()
  })
  requestAnimationFrame(tick)
  boot()
}
