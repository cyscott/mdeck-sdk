#!/usr/bin/env node
import { once } from 'node:events'
import { tools, callTool, resources, readResource } from '../tools.mjs'
import { MD01_SDK_VERSION } from '../../validator/src/index.ts'

const versions = ['2025-03-26', '2024-11-05']
const failure = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } })
async function dispatch(request) {
  if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string' ||
      ('id' in request && !['string', 'number'].includes(typeof request.id))) return failure(null, -32600, 'Invalid Request')
  const { id, method, params = {} } = request
  // Notifications (including notifications/initialized) have no response.
  if (id === undefined) return
  if (params === null || Array.isArray(params) || typeof params !== 'object') return failure(id, -32602, 'Invalid params')
  let result
  switch (method) {
    case 'initialize':
      result = { protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0],
        serverInfo: { name: 'mdeck-mcp', version: MD01_SDK_VERSION },
        capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false } } }
      break
    case 'ping': result = {}; break
    case 'tools/list': result = { tools }; break
    case 'tools/call':
      if (!tools.some(t => t.name === params.name)) return failure(id, -32602, 'Unknown tool')
      try { result = await callTool(params.name, params.arguments ?? {}) }
      catch (e) { result = { isError: true, content: [{ type: 'text', text: e.message }] } }
      break
    case 'resources/list': result = { resources: await resources() }; break
    case 'resources/templates/list': result = { resourceTemplates: [] }; break
    case 'resources/read':
      try { result = { contents: [await readResource(params.uri)] } }
      catch (e) { return failure(id, -32002, e.message) }
      break
    default: return failure(id, -32601, 'Method not found')
  }
  return { jsonrpc: '2.0', id, result }
}
async function send(message, framed) {
  if (!message) return
  const json = JSON.stringify(message)
  const payload = framed ? `Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}` : json + '\n'
  if (!process.stdout.write(payload)) await once(process.stdout, 'drain')
}
async function handle(bytes, framed) {
  let request
  try { request = JSON.parse(bytes.toString('utf8')) }
  catch { return send(failure(null, -32700, 'Parse error'), framed) }
  try { await send(await dispatch(request), framed) }
  catch (e) { await send(failure(request?.id ?? null, -32603, e.message), framed) }
}

// Content-Length is a byte count, not a UTF-16 string length. Buffer partial
// frames across reads and mirror the transport used by each individual call.
let buffer = Buffer.alloc(0)
const maximum = 8 * 1024 * 1024
for await (const chunk of process.stdin) {
  buffer = Buffer.concat([buffer, chunk])
  while (buffer.length) {
    const newline = buffer.indexOf(10)
    if (newline < 0) break
    const first = buffer.toString('ascii', 0, newline).trim()
    const header = /^content-length:\s*(\d+)$/i.exec(first)
    if (header) {
      const end = buffer.indexOf('\r\n\r\n'), length = Number(header[1])
      if (length > maximum) throw Error('Frame too large')
      if (end < 0 || buffer.length < end + 4 + length) break
      await handle(buffer.subarray(end + 4, end + 4 + length), true)
      buffer = buffer.subarray(end + 4 + length)
    } else {
      if (first) await handle(buffer.subarray(0, newline), false)
      buffer = buffer.subarray(newline + 1)
    }
  }
  if (buffer.length > maximum) throw Error('Frame too large')
}
if (buffer.length) await handle(buffer, false)
