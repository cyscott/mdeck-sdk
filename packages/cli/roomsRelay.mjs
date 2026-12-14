// Loopback only. No dependencies, compression, peer signaling or outbound connections.
import { createHash, randomBytes } from 'node:crypto'
import { chromeFactory } from './linkBrowser.mjs'
const { localRoom } = chromeFactory()
const maxPacket = 8192
const utf8 = new TextDecoder('utf-8', { fatal: true })

export function relayOrigin(value) {
  if (value === undefined) return null
  if (!/^wss?:\/\/(?:[a-zA-Z0-9.-]+|\[::1\])(?::\d+)?\/?$/.test(value)) throw Error('Expected --net socket origin only')
  const url = new URL(value)
  if (url.protocol !== 'wss:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    throw Error('Use wss for non-loopback --net')
  return url.origin
}

// RFC 6455 server frames are not masked. A full welcome can exceed 65535 bytes.
function frame(op, payload) {
  const n = payload.length
  const header = Buffer.alloc(n < 126 ? 2 : n < 65536 ? 4 : 10)
  header[0] = 128 | op
  header[1] = n < 126 ? n : n < 65536 ? 126 : 127
  if (header.length === 4) header.writeUInt16BE(n, 2)
  if (header.length === 10) header.writeBigUInt64BE(BigInt(n), 2)
  return Buffer.concat([header, payload])
}

function connection(socket, room, head, release) {
  const id = 'p_' + randomBytes(6).toString('hex')
  let buffer = Buffer.alloc(0), partial = null, ended = false, since = Date.now(), frames = 0
  function finish() {
    if (ended) return
    ended = true
    room.leave(id)
    release()
  }
  function close(code, payload) {
    if (ended) return
    finish()
    const reason = Buffer.alloc(2)
    reason.writeUInt16BE(code)
    socket.end(frame(8, payload ?? reason))
    socket.setTimeout(1000, () => socket.destroy())
  }
  function write(op, payload) {
    if (ended) return
    if (socket.writableLength + payload.length > 384 * 1024) return close(1009)
    socket.write(frame(op, payload))
  }
  function read(chunk) {
    if (ended) return
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk
    while (!ended && buffer.length >= 2) {
      const [first, second] = buffer, fin = first & 128, op = first & 15
      let n = second & 127, offset = 2
      if ((first & 112) || !(second & 128) || ![0,1,2,8,9,10].includes(op)) return close(1002)
      if (op >= 8 && (!fin || n > 125)) return close(1002)
      if (n === 127) return close(1009)
      if (n === 126) {
        if (buffer.length < 4) return
        n = buffer.readUInt16BE(2); offset = 4
        if (n < 126) return close(1002)
      }
      if (op < 8 && n + (partial?.length ?? 0) > maxPacket) return close(1009)
      if (buffer.length < offset + 4 + n) return
      if (Date.now() - since >= 1000) { frames = 0; since = Date.now() }
      if (++frames > 512) return close(1008)
      const data = buffer.subarray(offset + 4, offset + 4 + n)
      for (let i = 0; i < n; i++) data[i] ^= buffer[offset + (i % 4)]
      buffer = buffer.subarray(offset + 4 + n)
      if (op === 8) {
        if (n === 1) return close(1002)
        if (n) {
          const code = data.readUInt16BE(0)
          if (code < 1000 || code >= 5000 || (code >= 1015 && code < 3000) || [1004,1005,1006].includes(code)) return close(1002)
          try { utf8.decode(data.subarray(2)) } catch { return close(1007) }
        }
        return close(1000, data)
      }
      if (op === 9) { write(10, data); continue }
      if (op === 10) continue
      if (op === 2) return close(1003)
      if ((op === 0) !== !!partial) return close(1002)
      const message = partial ? Buffer.concat([partial, data]) : data
      if (!fin) { partial = message; continue }
      partial = null
      let text
      try { text = utf8.decode(message) } catch { return close(1007) }
      room.input(id, text)
    }
  }
  socket.on('error', () => socket.destroy())
  socket.on('close', finish)
  socket.on('end', () => { finish(); socket.end() })
  socket.setTimeout(90000, () => socket.destroy())
  if (!room.join(id, packet => write(1, Buffer.from(JSON.stringify(packet))))) return close(1008)
  socket.on('data', read)
  if (head.length) read(head)
}

export function installRelay(server, context) {
  const rooms = new Map(), sockets = new Set()
  server.on('upgrade', (req, socket, head) => {
    const { origin, cart } = context()
    const h = req.headers, key = h['sec-websocket-key']
    const match = /^\/rooms\/(md-[a-z0-9-]{1,45})\/([A-Z0-9]{4,8})$/.exec(req.url)
    if (!origin || !cart?.multiplayer || !match || match[1] !== `md-${cart.id}` || sockets.size >= 64 ||
        h.origin !== origin || `http://${h.host}` !== origin || req.method !== 'GET' ||
        h.upgrade?.toLowerCase() !== 'websocket' || !/\bupgrade\b/i.test(h.connection) ||
        h['sec-websocket-version'] !== '13' || !/^[a-zA-Z0-9+/]{22}==$/.test(key)) {
      socket.on('error', () => socket.destroy())
      return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    }
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    const code = match[2]
    const room = rooms.get(code) ?? localRoom(match[1], code, cart.multiplayer.maxPlayers)
    rooms.set(code, room)
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    connection(socket, room, head, () => {
      if (!room.size() && rooms.get(code) === room) rooms.delete(code)
    })
  })
  return () => {
    for (const socket of sockets) socket.destroy()
    rooms.clear()
  }
}
